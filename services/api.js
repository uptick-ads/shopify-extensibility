import { isEmpty, isPresent } from "../utilities/present.js";
import { emailHashes } from "../utilities/hashing.js";
import { takeSubmission } from "./submission.js";
import {
  buildFetchFailureContext,
  documentVisibilityContext,
  isLikelyFetchTeardown,
  mergeCaptureContext,
} from "../utilities/fetchFailureContext.js";

const MAX_REDIRECTS = 3;
const OFFER_VIEWED_CAPTURE_SAMPLE_RATE = 0.1;
const FETCH_TIMEOUT_MS = 8000;
const INTEGRATION_TYPE = "shopify_extensibility";
const INTEGRATION_VERSION = "1.2.0";
// Shopify only renders a sheet for extensions that declare this capability.
const CUSTOMER_PRIVACY_CAPABILITY = "collect_buyer_consent.customer_privacy";
// Suffix of each customer privacy query param, and the Shopify category it reports.
const PRIVACY_CATEGORIES = [["a", "analytics"], ["m", "marketing"], ["p", "preferences"], ["s", "saleOfData"]];
const EXPECTED_EMPTY_RESULT_HTTP_STATUSES = new Set([403, 410, 422]);
const EXPECTED_EMPTY_RESULT_ERROR_CODES = new Set([
  "placement_disabled",
  "site_blocked",
  "flow_expired",
]);

export default class Api {
  constructor({
    integrationId = null,
    captureWarning = null,
    captureException = null,
    fetchFunction = null,
    baseURL = "https://api.uptick.com",
    options = {}
  } = {}) {
    if (isEmpty(baseURL)) {
      throw new Error("baseURL is required.");
    }

    // Initialize default functions
    if (captureException == null) {
      captureException = (exception, context) => { console.error(`Uptick Error: Exception: ${exception}. Context: ${context}`); };
    }

    if (captureWarning == null) {
      captureWarning = (message) => { console.warn(`Uptick Warning: ${message}`); };
    }

    // Set variables from constructor
    this.captureException = captureException;
    this.captureWarning = captureWarning;
    this.fetchFunction = fetchFunction || ((...args) => fetch(...args));
    this.baseURL = baseURL;
    this.options = options || {};

    if (isPresent(integrationId)) {
      this.flowURL = `${this.baseURL}/places/${integrationId}/flows/new`;
    } else {
      this.flowURL = `${this.baseURL}/places/flows/shopify`;
    }

    // Set defaults
    this.noop = () => {};
    this.setLoading = this.noop;
    this.flow = null;
  }

  setup({ shopApi, setLoading }) {
    this.shopApi = shopApi;
    this.setLoading = setLoading || this.noop;
  }

  // placement is order_confirmation | order_status
  async getInitialOffer(placement) {
    if (this.shopApi == null) {
      this.captureException(new Error("Shop API is required."));
      return false;
    }

    if (["order_status", "order_confirmation"].includes(placement) === false) {
      this.captureException(new Error("Placement must be order_status or order_confirmation"), { extra: { placement } });
      return false;
    }

    if (this.flow != null) {
      this.captureException(new Error("getInitialOffer was already called."));
      return false;
    }

    // Get flow to use for all offers
    const url = new URL(this.flowURL);

    try {
      this.addParam(url, placement, "placement");

      // The server selects the flow's offers and route when it creates the flow, so it needs the same params as an offer request.
      // Best-effort as in getOfferBase, since reading protected customer data can throw and must not block the flow.
      try {
        this.addShopApiParams(url);
      } catch (error) {
        this.captureException(error, { extra: { message: "Unable to get shop api information" } });
      }

      // Sent when the flow is created only, not with every offer. Best-effort like the params above.
      try {
        this.addPrivacyParams(url);
      } catch (error) {
        this.captureException(error, { extra: { message: "Unable to get customer privacy information" } });
      }

      // Pass editor context if present (theme/checkout editor preview)
      if (this.shopApi?.extension?.editor) {
        // await new Promise(resolve => setTimeout(resolve, 100000));
        url.searchParams.set("editor", "1");
      }

      // Add options to URL
      this.addOptionsToUrl(url);

      // Avoid CORS redirect issues in Safari for the /shopify endpoint
      const shopLookup = this.flowURL.endsWith("/places/flows/shopify");
      if (shopLookup) {
        url.searchParams.set("no_redirect", "1");
      }

      this.setLoading(true);
      const [flow, flowContext] = await this.fetchResult(url.toString(), { setLoader: this.noop });
      this.flow = flow;
      if (this.handleFetchResultContext(flowContext)) {
        return false;
      }

      // Handle no_redirect response — follow flow_url if present
      if (isPresent(this.flow?.flow_url)) {
        const flowUrl = this.flow.flow_url;
        // Body fields go on the request that creates the flow, and only when the /shopify lookup asks for them.
        // A host that passes an integration id skips that lookup, so it never sends them.
        const body = shopLookup && this.flow.options?.include_identifiers === true ? this.flowRequestBody() : null;
        const flowOptions = body == null ? { setLoader: this.noop } : { method: "POST", setLoader: this.noop, body };
        const [redirectFlow, redirectFlowContext] = await this.fetchResult(flowUrl, flowOptions);
        this.flow = redirectFlow;
        if (this.handleFetchResultContext(redirectFlowContext)) {
          return false;
        }

        if (isPresent(this.flow?.flow_url)) {
          this.captureException(new Error("Unexpected second flow_url redirect."), { extra: { flow_url: this.flow.flow_url } });
          return false;
        }
      }

      if (this.flow == null) {
        this.captureWarning("Unable to get flow. Response was null.");
        return false;
      }

      if (isEmpty(this.flow?.links?.next_offer)) {
        this.captureWarning("Flow did not contain first offer.");
        return false;
      }

      return await this.getOfferBase(this.flow.links.next_offer, { setLoader: this.noop });
    } catch (error) {
      this.captureException(error, { extra: { url: url.toString() } });
      return false;
    } finally {
      this.setLoading(false);
    }
  }

  /**
   * Follows a next-offer link. If the link staged an event for this URL (such as a survey's feedback), it posts
   * alongside the request for the next offer without holding it up.
   */
  async getNextOffer(nextOfferURL) {
    // Taken first so a call that fails its checks below still clears what was staged.
    const submission = takeSubmission(nextOfferURL);
    if (submission != null) {
      // A failed event never keeps the shopper from the next offer; postEvent has already reported it.
      Promise.resolve(this.postEvent(submission.event, submission.values)).catch((error) => {
        this.captureException(error, { extra: { message: "Unhandled error in postEvent" } });
      });
    }

    if (this.shopApi == null) {
      this.captureException(new Error("Shop API is required."));
      return false;
    }

    if (this.flow == null) {
      this.captureException(new Error("getInitialOffer was not called first or wasn't successful."));
      return false;
    }

    if (isEmpty(nextOfferURL)) {
      this.captureException(new Error("Next offer URL is required."));
      return false;
    }

    let method = "POST";
    if (nextOfferURL.toLowerCase().includes("offers/new")) {
      method = "GET"; // New offers are fetched with GET
    }

    return await this.getOfferBase(nextOfferURL, { method, setLoader: this.setLoading });
  }

  /**
   * @private Internal offer-fetch implementation. Public callers should use getInitialOffer/getNextOffer.
   */
  async getOfferBase(offerURL, { method, setLoader, _redirectCount = 0 } = {}) {
    if (_redirectCount >= MAX_REDIRECTS) {
      this.captureException(new Error("Maximum offer redirects exceeded."), { extra: { offerURL, _redirectCount } });
      return false;
    }

    const url = new URL(offerURL);

    try {
      this.addShopApiParams(url);

      // Add options to URL
      this.addOptionsToUrl(url);
    } catch (error) {
      this.captureException(error, { extra: { message: "Unable to get shop api information" } });
    }

    // Avoid CORS redirect issues for reject endpoints
    if (method === "POST") {
      url.searchParams.set("no_redirect", "1");
    }

    const fetchOptions = { method, setLoader };

    const [offerResult, offerContext] = await this.fetchResult(url.toString(), fetchOptions);
    if (this.handleFetchResultContext(offerContext)) {
      return false;
    }

    // Handle no_redirect response — follow next_offer_url if present
    if (isPresent(offerResult?.next_offer_url)) {
      return await this.getOfferBase(offerResult.next_offer_url, { setLoader, _redirectCount: _redirectCount + 1 });
    }

    if (offerResult == null) {
      this.captureWarning("Unable to get offer result was null.");
      return false;
    }

    if (offerResult.data == null) {
      this.captureWarning("Unable to get offer, no data was present.");
      return false;
    }

    // A survey stands in for the next offer and renders the same way, so the flow treats it as one.
    const offerData = offerResult.data.find((item) => item.type === "offer" || item.type === "survey");
    if (offerData == null) {
      // No more offers
      return false;
    }

    if (offerData.children == null) {
      this.captureWarning("Offer contained no data.");
      return false;
    }

    offerData.links = offerResult.links;
    // Send without blocking
    Promise.resolve(this.offerViewedEvent(offerData)).catch((error) => {
      this.captureException(error, { extra: { message: "Unhandled error in offerViewedEvent" } });
    });
    return offerData;
  }

  /**
   * @private Posts an event a segment declares (`{url, ev, data}`) with the field values the shopper entered.
   * The values go in a form body, which keeps the shopper's comment out of the URL and needs no CORS preflight.
   * Resolves to whether the post succeeded; fetchResult has already reported a failure.
   */
  async postEvent(event, values = {}) {
    if (isEmpty(event?.url) || isEmpty(event?.ev)) {
      this.captureWarning("Segment event was missing its url or ev.");
      return false;
    }

    const body = new URLSearchParams();
    body.set("ev", event.ev);
    Object.entries({ ...(event.data || {}), ...values }).forEach(([key, value]) => {
      if (isPresent(value)) {
        body.set(`data[${key}]`, String(value));
      }
    });

    const [, context] = await this.fetchResult(event.url, {
      method: "POST",
      setLoader: this.noop,
      parseJson: false,
      body,
    });
    return context?.error == null && (context?.responseStatus == null || context.responseStatus < 400);
  }

  /**
   * @private Fire-and-forget telemetry helper used by getOfferBase.
   * Takes the item getOfferBase returns, which already carries the response's `links`.
   */
  async offerViewedEvent(item) {
    // An item declares its own view event; offers from servers that predate `events` fall back to `links.offer_event`.
    const view = item?.events?.view ?? { url: item?.links?.offer_event, ev: "offer_viewed" };
    if (isEmpty(view.url) || isEmpty(view.ev)) {
      this.captureWarning("Unable to find offer event link from offer.");
      return;
    }

    const telemetryCaptureContext = {
      level: "warning",
      extra: {
        non_blocking: true,
        telemetry_event: view.ev,
      },
      tags: {
        "uptick.non_blocking": "true",
        "uptick.request_importance": "telemetry",
        "uptick.telemetry_event": view.ev,
      },
    };

    try {
      let url = new URL(view.url);

      this.addParam(url, view.ev, "ev"); // Event Type
      this.addParam(url, this.getTimeStamp(), "ts"); // Current Timestamp
      this.addParam(url, this.shopApi?.shop?.storefrontUrl, "dl"); // Location
      this.addParam(url, this.shopApi?.shop?.storefrontUrl, "rl"); // Referrer
      if (typeof navigator !== "undefined") {
        this.addParam(url, navigator?.language, "de"); // Navigator Language
        this.addParam(url, navigator?.userAgent, "ua"); // User Agent string
      }

      const [result] = await this.fetchResult(url.toString(), {
        method: "POST",
        setLoader: this.noop,
        parseJson: false,
        captureContext: telemetryCaptureContext,
        captureFailureSampleRate: OFFER_VIEWED_CAPTURE_SAMPLE_RATE,
      });
      return result;
    } catch (error) {
      // Offer-viewed telemetry should not affect rendering or pollute error monitoring.
      if (this.shouldCaptureFetchFailure(OFFER_VIEWED_CAPTURE_SAMPLE_RATE)) {
        this.captureException(error, {
          message: "Offer viewed event failed:",
          ...telemetryCaptureContext,
        });
      }
    }
  }

  /**
   * @private Current timestamp wrapper for tests and request telemetry.
   */
  getTimeStamp() {
    return new Date().getTime();
  }

  /**
   * @private Adds configured integration options to API request URLs.
   */
  addOptionsToUrl(url) {
    if (this.options && typeof this.options === "object") {
      Object.keys(this.options).forEach(key => {
        const value = this.options[key];
        if (isPresent(value)) {
          this.addParam(url, value, key);
        }
      });
    }
  }

  /**
   * @private Safely adds a non-empty query parameter to a request URL.
   */
  addParam(url, value, query_param_key) {
    try {
      if (isPresent(value)) {
        url.searchParams.set(query_param_key, value);
      }
    } catch (error) {
      this.captureException(error, { extra: { message: "Unable to set shop api key", query_param_key, value } });
    }
  }

  /**
   * @private Adds the shop, order, and customer params shared by flow and offer requests.
   */
  addShopApiParams(url) {
    // Shop information
    this.addParam(url, this.shopApi?.shop?.myshopifyDomain, "shop_myshopify_domain");
    this.addParam(url, this.shopApi?.shop?.id, "shop_id");
    this.addParam(url, this.shopApi?.shop?.name, "shop_name");
    this.addParam(url, this.shopApi?.shop?.storefrontUrl, "dl");
    this.addParam(url, this.shopApi?.shop?.storefrontUrl, "rl");

    // Order Price information
    this.addParam(url, this.shopApi?.orderConfirmation?.current?.number || this.shopApi?.order?.current?.confirmationNumber, "confirmation_number");
    this.addParam(url, this.shopApi?.order?.current?.name, "order_name");
    this.addParam(url, this.shopApi?.cost?.totalAmount?.current?.currencyCode, "currency");
    this.addParam(url, this.shopApi?.cost?.totalAmount?.current?.amount, "total_price");
    this.addParam(url, this.shopApi?.cost?.totalShippingAmount?.current?.amount, "shipping_price");
    this.addParam(url, this.orderHasDiscount(), "discount");

    // Extension information, ahead of the customer and address reads so one of those throwing doesn't drop it.
    this.addParam(url, this.shopApi?.extension?.target, "shop_target");
    this.addParam(url, this.shopApi?.extension?.version, "shop_script_version");
    this.addParam(url, this.shopApi?.extension?.apiVersion, "shop_api_version");
    this.addParam(url, this.customerPrivacyCapability(), "cpc");

    // Customer information
    if (this.canSendShopperIdentifiers()) {
      this.addParam(url, this.shopApi?.buyerIdentity?.customer?.current?.id, "customer_id");
    }

    // Address information (may fail if shop doesn't have access)
    this.addParam(url, this.shopApi?.shippingAddress?.current?.firstName || this.shopApi?.billingAddress?.current?.firstName, "first_name");
    this.addParam(url, this.shopApi?.shippingAddress?.current?.countryCode || this.shopApi?.billingAddress?.current?.countryCode, "country_code");
    this.addParam(url, this.shopApi?.shippingAddress?.current?.zip || this.shopApi?.billingAddress?.current?.zip, "zip");
  }

  /**
   * @private Returns "t" when the extension has Shopify's customer privacy capability, or undefined when it doesn't or that can't be read.
   * Shopify only renders a sheet for extensions with it, so the platform checks this flag before sending one. It is left off instead of sent as "f".
   */
  customerPrivacyCapability() {
    // Caught here like orderHasDiscount, so a failure is reported on its own and the params and options after it are still sent.
    try {
      const capabilities = this.shopApi?.extension?.capabilities;
      const list = capabilities?.value ?? capabilities?.current;
      return Array.isArray(list) && list.includes(CUSTOMER_PRIVACY_CAPABILITY) ? "t" : undefined;
    } catch (error) {
      this.captureException(error, { extra: { message: "Unable to read extension capabilities" } });
      return undefined;
    }
  }

  /**
   * @private Adds the shopper's privacy flags from Shopify, one short param each, with t, f, or u for a flag that isn't set.
   * vc* is what the shopper chose and al* is what Shopify allows right now, each for analytics, marketing, preferences and sale of data.
   * sdr is whether the region requires a sale of data opt-out, and ssb is whether a consent banner should show.
   */
  addPrivacyParams(url) {
    const privacy = this.shopApi?.customerPrivacy?.current;
    if (privacy == null) {
      return;
    }

    const flag = (value) => {
      if (typeof value !== "boolean") {
        return "u";
      }
      return value ? "t" : "f";
    };

    const params = PRIVACY_CATEGORIES.flatMap(([suffix, category]) => [
      [`vc${suffix}`, flag(privacy.visitorConsent?.[category])],
      [`al${suffix}`, flag(privacy.allowedProcessing?.[category])],
    ]);
    params.push(["sdr", flag(privacy.saleOfDataRegion)], ["ssb", flag(privacy.shouldShowBanner)]);

    // Set only once every flag has been read, so a read that throws sends none of them instead of a partial set.
    params.forEach(([key, value]) => url.searchParams.set(key, value));
  }

  /**
   * @private Whether customer_id and the email hashes may be sent.
   * They are withheld only when Shopify explicitly disallows marketing or the sale of data, and the offer is still requested without them.
   * A flag that is missing or unreadable is unknown, not a refusal, so the identifiers are still sent.
   */
  canSendShopperIdentifiers() {
    try {
      const allowed = this.shopApi?.customerPrivacy?.current?.allowedProcessing;
      return allowed?.marketing !== false && allowed?.saleOfData !== false;
    } catch {
      // Not reported here: this runs on every request, and addPrivacyParams already reports a read that throws on the flow request.
      return true;
    }
  }

  /**
   * @private Builds the form body for the flow request, or null when there is nothing to send in one.
   * Hashes of the buyer's email go here and never in a URL, and the email itself is never sent.
   */
  flowRequestBody() {
    if (!this.canSendShopperIdentifiers()) {
      return null;
    }

    // Best-effort: reading protected customer data can throw, and the flow must still be created without it.
    try {
      const hashes = emailHashes(this.shopApi?.buyerIdentity?.email?.current);
      if (hashes == null) {
        return null;
      }

      const body = new URLSearchParams();
      body.set("email_sha256", hashes.canonical);
      // The two forms only differ for an address with a +tag or a Gmail address with dots.
      if (hashes.basic !== hashes.canonical) {
        body.set("email_sha256_basic", hashes.basic);
      }
      return body;
    } catch {
      // The original error is left out on purpose, since its message could carry the email.
      this.captureException(new Error("Unable to build flow request body"));
      return null;
    }
  }

  /**
   * @private Returns "true" or "false" for discount targeting, or undefined when Shopify exposes no discount data.
   */
  orderHasDiscount() {
    // Discounts are read from three Shopify APIs and walk every line, so a failure here is reported on its own and must not stop the params after it.
    try {
      const codes = this.shopApi?.discountCodes?.current;
      const allocations = this.shopApi?.discountAllocations?.current;
      const lines = this.shopApi?.lines?.current;
      if (codes == null && allocations == null && lines == null) return undefined;

      // Automatic discounts have no code, and line item discounts only appear on the line.
      const discounted = codes?.length > 0 || allocations?.length > 0 || lines?.some((line) => line.discountAllocations?.length > 0);
      return discounted ? "true" : "false";
    } catch (error) {
      this.captureException(error, { extra: { message: "Unable to read order discounts" } });
      return undefined;
    }
  }

  /**
   * @private Adds integration identifiers as query params to avoid CORS preflight headers.
   */
  urlWithIntegrationParams(url) {
    try {
      const requestUrl = new URL(url);

      requestUrl.searchParams.set("integration_type", INTEGRATION_TYPE);
      requestUrl.searchParams.set("integration_version", INTEGRATION_VERSION);

      return requestUrl.toString();
    } catch {
      return url;
    }
  }

  /**
   * @private Builds an abort signal wrapper for request timeouts.
   */
  createAbortTimeout(timeoutMs) {
    if (timeoutMs == null || timeoutMs <= 0 || typeof AbortController === "undefined") {
      return {};
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    return {
      signal: controller.signal,
      clear: () => clearTimeout(timeoutId),
      timedOut: () => timedOut,
    };
  }

  /**
   * @private Converts a non-ok HTTP response into the error captured by Sentry.
   */
  httpErrorFromResponse(response) {
    const error = new Error(`Fetch failed with HTTP status ${response.status}`);
    error.name = "HttpError";
    return error;
  }

  /**
   * @private Extracts structured metadata from known non-ok response bodies.
   */
  async fetchResultContextFromResponse(response) {
    if (
      response?.ok !== false ||
      !EXPECTED_EMPTY_RESULT_HTTP_STATUSES.has(response.status) ||
      typeof response.json !== "function"
    ) {
      return {};
    }

    try {
      const body = await response.json();

      return {
        code: body?.errors?.[0]?.code,
        title: body?.errors?.[0]?.title,
        responseStatus: response.status,
      };
    } catch {
      return {};
    }
  }

  /**
   * @private Indicates whether a non-ok response is an expected empty API result.
   */
  isExpectedEmptyFetchResult(context) {
    return EXPECTED_EMPTY_RESULT_ERROR_CODES.has(context?.code);
  }

  /**
   * @private Returns the warning text for expected empty API responses.
   */
  fetchResultWarningMessage(context) {
    if (!this.isExpectedEmptyFetchResult(context)) {
      return null;
    }

    if (isPresent(context?.title) && isPresent(context?.code)) {
      return `${context.title} (${context.code}).`;
    }

    if (isPresent(context?.title)) {
      return context.title;
    }

    if (isPresent(context?.code)) {
      return `API returned expected empty result (${context.code}).`;
    }

    return null;
  }

  /**
   * @private Handles expected empty API responses. Returns true when callers should stop.
   */
  handleFetchResultContext(context) {
    if (!this.isExpectedEmptyFetchResult(context)) {
      return false;
    }

    const warningMessage = this.fetchResultWarningMessage(context);
    if (isPresent(warningMessage)) {
      this.captureWarning(warningMessage);
    }

    return true;
  }

  /**
   * @private Samples low-priority fetch failures.
   */
  shouldCaptureFetchFailure(sampleRate) {
    return sampleRate >= 1 || Math.random() < sampleRate;
  }

  /**
   * @private Internal transport helper. Returns [result, context]; public callers should not use directly.
   */
  async fetchResult(url, {
    method = "GET",
    setLoader,
    parseJson = true,
    captureContext = {},
    captureFailureSampleRate = 1,
    fetchTimeoutMs = FETCH_TIMEOUT_MS,
    fetchFunction = this.fetchFunction,
    body,
  } = {}) {
    const normalizedMethod = (method ?? "GET").toUpperCase();
    const requestUrl = this.urlWithIntegrationParams(url);
    const updateLoader = typeof setLoader === "function" ? setLoader : this.noop;
    const startedAt = this.getTimeStamp();
    let phase = "fetch";
    let rawResult = null;
    let apiErrorContext = {};
    let abortTimeout = {};

    updateLoader(true);

    try {
      abortTimeout = this.createAbortTimeout(fetchTimeoutMs);
      rawResult = await fetchFunction(requestUrl, {
        method: normalizedMethod,
        redirect: "follow",
        cache: "no-cache",
        signal: abortTimeout.signal,
        headers: {
          Accept: "application/json",
        },
        ...(body == null ? {} : { body }),
      });

      if (rawResult?.ok === false) {
        phase = "http_status";
        abortTimeout.clear?.();
        apiErrorContext = {
          ...await this.fetchResultContextFromResponse(rawResult),
          phase,
          responseStatus: rawResult.status,
        };

        if (this.isExpectedEmptyFetchResult(apiErrorContext)) {
          return [null, apiErrorContext];
        }

        throw this.httpErrorFromResponse(rawResult);
      }

      if (parseJson) {
        phase = "parse_json";
        return [await rawResult.json(), {
          phase,
          responseStatus: rawResult?.status,
        }];
      }

      phase = "read_body";
      return [rawResult.body, {
        phase,
        responseStatus: rawResult?.status,
      }];
    } catch (error) {
      const timedOut = abortTimeout.timedOut?.();
      const visibilityContext = documentVisibilityContext();
      const likelyTeardown = isLikelyFetchTeardown({
        phase,
        response: rawResult,
        timedOut,
        visibilityContext,
      });

      let captured = false;

      if (likelyTeardown !== true && this.shouldCaptureFetchFailure(captureFailureSampleRate)) {
        const context = buildFetchFailureContext(requestUrl, {
          method: normalizedMethod,
          parseJson,
          phase,
          startedAt,
          endedAt: this.getTimeStamp(),
          error,
          response: rawResult,
          apiErrorContext,
          timeoutMs: fetchTimeoutMs,
          timedOut,
          visibilityContext,
          likelyTeardown,
        });

        this.captureException(error, mergeCaptureContext(context, captureContext));
        captured = true;
      }

      return [null, {
        captured,
        error,
        likelyTeardown,
        phase,
        responseStatus: rawResult?.status,
        ...apiErrorContext,
        timedOut,
      }];
    } finally {
      abortTimeout.clear?.();
      updateLoader(false);
    }
  }
}
