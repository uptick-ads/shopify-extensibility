import {
  describe,
  expect,
  test,
  jest,
  afterAll,
  beforeEach
} from "@jest/globals";
import Api from "./api";
import { stageSubmission, takeSubmission } from "./submission";
import { isPresent } from "../utilities/present";

const offerUrlBase = "https://api.uptick.com/v1/places/place-id/flows/flow-id/offers/new?event_id=event-id&index=0";
const integrationType = "shopify_extensibility";
const integrationVersion = "1.2.0";

function fetchUrl(url) {
  const requestUrl = new URL(url);
  requestUrl.searchParams.set("integration_type", integrationType);
  requestUrl.searchParams.set("integration_version", integrationVersion);
  return requestUrl.toString();
}

function fetchOptions(method) {
  return {
    method,
    redirect: "follow",
    cache: "no-cache",
    signal: expect.any(Object),
    headers: {
      Accept: "application/json",
    }
  };
}

function fetchTuple(result, context = {}) {
  return [result, context];
}

function fetchResultOptions(options = {}) {
  const expectedOptions = { ...options };

  if (expectedOptions.method === undefined) {
    delete expectedOptions.method;
  }

  return expect.objectContaining(expectedOptions);
}

function setDocumentVisibility({ visibilityState, hidden }) {
  const originalDocument = global.document;
  const hadDocument = typeof global.document !== "undefined";

  if (!hadDocument) {
    Object.defineProperty(global, "document", {
      configurable: true,
      value: {},
    });
  }

  const visibilityDescriptor = Object.getOwnPropertyDescriptor(global.document, "visibilityState");
  const hiddenDescriptor = Object.getOwnPropertyDescriptor(global.document, "hidden");

  Object.defineProperty(global.document, "visibilityState", {
    configurable: true,
    value: visibilityState,
  });
  Object.defineProperty(global.document, "hidden", {
    configurable: true,
    value: hidden,
  });

  return () => {
    if (!hadDocument) {
      delete global.document;
      return;
    }

    global.document = originalDocument;

    if (visibilityDescriptor == null) {
      delete global.document.visibilityState;
    } else {
      Object.defineProperty(global.document, "visibilityState", visibilityDescriptor);
    }

    if (hiddenDescriptor == null) {
      delete global.document.hidden;
    } else {
      Object.defineProperty(global.document, "hidden", hiddenDescriptor);
    }
  };
}

function createApi(includeShopApi = true, { integrationId = null, includeShippingAddress = true, options = {} } = {}) {
  const shopApi = {
    shop: {
      id: "shopid",
      name: "The Shop",
      myshopifyDomain: "shop.shopify.com",
      storefrontUrl: "https://shop.shopify.com"
    },
    shippingAddress: {
      current: {
        firstName: "Bob",
        countryCode: "USA",
        zip: "84043"
      }
    },
    billingAddress: {
      current: {
        firstName: "Bob",
        countryCode: "USA",
        zip: "84043"
      }
    },
    orderConfirmation: {
      current: {
        number: "XYZ"
      }
    },
    order: {
      current: {
        name: "#123"
      }
    },
    cost: {
      totalAmount: {
        current: {
          currencyCode: "USD",
          amount: 853.25
        }
      },
      totalShippingAmount: {
        current: {
          amount: 75.32
        }
      }
    },
    buyerIdentity: {
      customer: {
        current: {
          id: "gid://shopify/Customer/8610705670358"
        }
      }
    },
    // Allows marketing and the sale of data, so customer_id and the email hashes are sent by default.
    customerPrivacy: {
      current: {
        allowedProcessing: {
          analytics: true,
          marketing: true,
          preferences: true,
          saleOfData: true
        }
      }
    },
    extension: {
      target: "thank-you.block",
      version: "uptick_58",
      apiVersion: "1.1.1",
      capabilities: {
        value: ["api_access", "network_access", "collect_buyer_consent.customer_privacy"]
      }
    }
  };

  if (!includeShippingAddress) {
    delete shopApi.shippingAddress;
  }

  const api = new Api({
    integrationId,
    captureException: jest.fn((x) => x),
    captureWarning: jest.fn((x) => x),
    options
  });
  api.setup({
    shopApi: includeShopApi ? shopApi : {
      shop: { // domain is minimum needed
        myshopifyDomain: "shop.shopify.com"
      }
    },
    setLoading: jest.fn((x) => x)
  });
  return api;
}

// Mirrors the rule in the api: customer_id is withheld only when Shopify explicitly disallows marketing or the sale of data.
function sendsShopperIdentifiers(api) {
  const allowed = api.shopApi?.customerPrivacy?.current?.allowedProcessing;
  return allowed?.marketing !== false && allowed?.saleOfData !== false;
}

// Mirrors addPrivacyParams, which sends the flags on the flow request only.
function addExpectedPrivacyParams(url, api) {
  const privacy = api.shopApi?.customerPrivacy?.current;
  if (privacy == null) {
    return;
  }

  const flag = (value) => {
    if (typeof value !== "boolean") {
      return "u";
    }
    return value ? "t" : "f";
  };

  [["a", "analytics"], ["m", "marketing"], ["p", "preferences"], ["s", "saleOfData"]].forEach(([suffix, category]) => {
    url.searchParams.set(`vc${suffix}`, flag(privacy.visitorConsent?.[category]));
    url.searchParams.set(`al${suffix}`, flag(privacy.allowedProcessing?.[category]));
  });
  url.searchParams.set("sdr", flag(privacy.saleOfDataRegion));
  url.searchParams.set("ssb", flag(privacy.shouldShowBanner));
}

function addExpectedShopApiParams(url, api) {
  if (api.shopApi?.shop?.myshopifyDomain != null) {
    url.searchParams.set("shop_myshopify_domain", api.shopApi.shop.myshopifyDomain);
  }
  if (api.shopApi?.shop?.id != null) {
    url.searchParams.set("shop_id", api.shopApi.shop.id);
  }
  if (api.shopApi?.shop?.name != null) {
    url.searchParams.set("shop_name", api.shopApi.shop.name);
  }

  if (api.shopApi?.shop?.storefrontUrl != null) {
    url.searchParams.set("dl", api.shopApi.shop.storefrontUrl);
    url.searchParams.set("rl", api.shopApi.shop.storefrontUrl);
  }

  if (api.shopApi?.orderConfirmation != null) {
    url.searchParams.set("confirmation_number", api.shopApi.orderConfirmation.current.number);
  }

  if (api.shopApi?.order != null) {
    url.searchParams.set("order_name", api.shopApi.order.current.name);
  }

  if (api.shopApi?.cost != null) {
    url.searchParams.set("currency", api.shopApi.cost.totalAmount.current.currencyCode);
    url.searchParams.set("total_price", api.shopApi.cost.totalAmount.current.amount);
    url.searchParams.set("shipping_price", api.shopApi.cost.totalShippingAmount.current.amount);
  }

  if (api.shopApi?.extension?.target != null) {
    url.searchParams.set("shop_target", api.shopApi.extension.target);
  }

  if (api.shopApi?.extension?.version != null) {
    url.searchParams.set("shop_script_version", api.shopApi.extension.version);
  }

  if (api.shopApi?.extension?.apiVersion != null) {
    url.searchParams.set("shop_api_version", api.shopApi.extension.apiVersion);
  }

  const capabilities = api.shopApi?.extension?.capabilities?.value ?? api.shopApi?.extension?.capabilities?.current;
  if (capabilities?.includes("collect_buyer_consent.customer_privacy")) {
    url.searchParams.set("cpc", "t");
  }

  if (sendsShopperIdentifiers(api) && api.shopApi?.buyerIdentity?.customer?.current?.id != null) {
    url.searchParams.set("customer_id", api.shopApi.buyerIdentity.customer.current.id);
  }

  if (api.shopApi?.shippingAddress != null) {
    url.searchParams.set("first_name", api.shopApi.shippingAddress.current.firstName);
    url.searchParams.set("country_code", api.shopApi.shippingAddress.current.countryCode);
    url.searchParams.set("zip", api.shopApi.shippingAddress.current.zip);
  }

  if (api.shopApi?.shippingAddress == null && api.shopApi?.billingAddress != null) {
    url.searchParams.set("first_name", api.shopApi.billingAddress.current.firstName);
    url.searchParams.set("country_code", api.shopApi.billingAddress.current.countryCode);
    url.searchParams.set("zip", api.shopApi.billingAddress.current.zip);
  }
}

function generateFlowURL(api, placement, integrationID = null) {
  if (isPresent(integrationID)) {
    expect(api.flowURL).toBe(`https://api.uptick.com/places/${integrationID}/flows/new`);
  } else {
    expect(api.flowURL).toBe("https://api.uptick.com/places/flows/shopify");
  }

  const url = new URL(api.flowURL);
  url.searchParams.set("placement", placement);
  addExpectedShopApiParams(url, api);
  addExpectedPrivacyParams(url, api);

  if (integrationID == null) {
    url.searchParams.set("no_redirect", "1");
  }

  return url.toString();
}

function generateOfferURL(api) {
  const url = new URL(offerUrlBase);

  addExpectedShopApiParams(url, api);

  // Add options to URL
  if (api.options && typeof api.options === "object") {
    Object.keys(api.options).forEach(key => {
      const value = api.options[key];
      if (isPresent(value)) {
        url.searchParams.set(key, value);
      }
    });
  }

  return url.toString();
}

afterAll(() => {
  jest.restoreAllMocks();
});

describe("api", () => {
  describe("constructor", () => {

    test("sets defaults on empty constructor", async () => {
      let api = new Api();

      // These are all the same for test or development
      expect(api.baseURL).toBe("https://api.uptick.com");
      expect(api.flowURL).toBe("https://api.uptick.com/places/flows/shopify");
      expect(api.captureException).toBeDefined();
      expect(api.captureWarning).toBeDefined();
      expect(api.setLoading).toBeDefined();
      expect(api.flow).toBeNull();
    });

    test("sets defaults with integrationId on constructor", async () => {
      let api = new Api({ integrationId: "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" });

      // These are all the same for test or development
      expect(api.baseURL).toBe("https://api.uptick.com");
      expect(api.flowURL).toBe("https://api.uptick.com/places/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE/flows/new");
      expect(api.captureException).toBeDefined();
      expect(api.captureWarning).toBeDefined();
      expect(api.setLoading).toBeDefined();
      expect(api.flow).toBeNull();
    });

    test("apiVersion is ignored on constructor with new flow url with integrationId", async () => {
      let api = new Api({ integrationId: "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE", apiVersion: "v1" });

      // These are all the same for test or development
      expect(api.baseURL).toBe("https://api.uptick.com");
      expect(api.flowURL).toBe("https://api.uptick.com/places/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE/flows/new");
      expect(api.captureException).toBeDefined();
      expect(api.captureWarning).toBeDefined();
      expect(api.setLoading).toBeDefined();
      expect(api.flow).toBeNull();
    });

    test("raises error when baseURL is missing", async () => {
      expect(() => {
        new Api({ baseURL: "" });
      }).toThrow("baseURL is required.");
    });

    test("can set properties", async () => {
      let noop = () => {};
      let api = new Api({
        captureException: noop,
        captureWarning: noop
      });

      expect(api.captureException).toBe(noop);
      expect(api.captureWarning).toBe(noop);
    });
  });

  describe("setup", () => {
    test("can set properties", async () => {
      // Initialize bare minimum
      let shopApi = {
        shop: { // domain is minimum needed
          myshopifyDomain: "shop.shopify.com"
        }
      };
      let noop = () => {};
      let api = new Api();
      api.setup({ shopApi, setLoading: noop });

      expect(api.shopApi).toBe(shopApi);
      expect(api.setLoading).toBe(noop);
    });

    test("will default setLoading", async () => {
      // Initialize bare minimum
      let shopApi = {
        shop: { // domain is minimum needed
          myshopifyDomain: "shop.shopify.com"
        }
      };
      let api = new Api();
      api.setup({ shopApi, setLoading: null });

      expect(api.shopApi).toBe(shopApi);
      expect(api.setLoading).toBe(api.noop);
    });
  });

  describe("getInitialOffer", () => {

    test("if shopApi is null returns", async () => {
      const api = new Api({ captureException: jest.fn((x) => x) });
      api.setup({ setLoading: jest.fn((x) => x) });
      const result = await api.getInitialOffer("order_status");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("Shop API is required."));
    });

    test("if placement is invalid returns", async () => {
      const api = createApi();
      const result = await api.getInitialOffer("something");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("Placement must be order_status or order_confirmation"), { extra: { placement: "something" } });
    });

    test("if flow already exists returns", async () => {
      const api = createApi();
      api.flow = true;
      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("getInitialOffer was already called."));
    });

    test("if flow result is null returns", async () => {
      const api = createApi();
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(null));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getInitialOffer("order_confirmation");

      expect(result).toBe(false);
      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateFlowURL(api, "order_confirmation"), fetchResultOptions({ setLoader: api.noop }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Unable to get flow. Response was null.");
    });

    test("sends customer and name on the flow request so targeting applies", async () => {
      const api = createApi();
      api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

      await api.getInitialOffer("order_confirmation");

      const url = new URL(api.fetchResult.mock.calls[0][0]);
      expect(url.searchParams.get("customer_id")).toBe(String(api.shopApi.buyerIdentity.customer.current.id));
      expect(url.searchParams.get("first_name")).toBe(api.shopApi.shippingAddress.current.firstName);
    });

    test("sends a zero total on the flow request so $0 orders can match a route", async () => {
      const api = createApi();
      api.shopApi.cost.totalAmount.current.amount = 0;
      api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

      await api.getInitialOffer("order_confirmation");

      const url = new URL(api.fetchResult.mock.calls[0][0]);
      expect(url.searchParams.get("total_price")).toBe("0");
      expect(url.searchParams.get("shipping_price")).toBe("75.32");
    });

    test("still requests the flow when protected customer data throws", async () => {
      const api = createApi();
      Object.defineProperty(api.shopApi, "shippingAddress", { get: () => { throw new Error("Protected customer data"); } });
      api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

      await api.getInitialOffer("order_confirmation");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      const url = new URL(api.fetchResult.mock.calls[0][0]);
      expect(url.searchParams.get("placement")).toBe("order_confirmation");
      expect(url.searchParams.get("customer_id")).toBe(String(api.shopApi.buyerIdentity.customer.current.id));
      expect(api.captureException).toHaveBeenCalledWith(expect.any(Error), { extra: { message: "Unable to get shop api information" } });
    });

    describe("request body", () => {
      const gmailCanonical = "d6117306485ed0e50afab3ac871e98f81699151f30281527d63ff5f233656c69";
      const gmailBasic = "5f0d1df1fc49e30424381b57b1d4c73e067772a4267dde043a19b026935602c8";
      const exampleCanonical = "86e0b9e56c17cc4d12387e1949b85053fbe73bc3ce5a1188713a9d300cc6133d";
      const exampleBasic = "c3374bcfe3572e09f37602e0e179782352c5e117a4a3767824abbaa21bbdef8b";

      const createdFlowUrl = "https://api.uptick.com/v1/places/place-id/flows/new?placement=order_confirmation";

      // The first request resolves the place and hands back the flow_url that creates the flow, plus what to send with it.
      const lookupResult = (options = { include_identifiers: true }) => ({ flow_url: createdFlowUrl, options });

      const flowRequest = async (email, { integrationId = null, lookup = lookupResult() } = {}) => {
        const api = createApi(true, { integrationId });
        api.shopApi.buyerIdentity.email = { current: email };
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([lookup, {}])
          .mockResolvedValueOnce([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(2);
        const [url, options] = api.fetchResult.mock.calls[0];
        const [createUrl, createOptions] = api.fetchResult.mock.calls[1];
        return { api, url, options, createUrl, createOptions };
      };

      test("posts both hashes to the flow_url for a Gmail address", async () => {
        const { api, url, options, createUrl, createOptions } = await flowRequest("  Jane.Doe+Promo@Gmail.com ");

        expect(url).toBe(generateFlowURL(api, "order_confirmation"));
        expect(options).toStrictEqual({ setLoader: api.noop });
        expect(createUrl).toBe(createdFlowUrl);
        expect(createOptions.method).toBe("POST");
        expect(Object.fromEntries(createOptions.body)).toStrictEqual({ email_sha256: gmailCanonical, email_sha256_basic: gmailBasic });
      });

      test("posts one hash when both forms match", async () => {
        const { createOptions } = await flowRequest("  Jane.Doe@Example.com ");

        expect(createOptions.method).toBe("POST");
        expect(Object.fromEntries(createOptions.body)).toStrictEqual({ email_sha256: exampleCanonical });
      });

      test("posts both hashes for any address with a +tag", async () => {
        const { createOptions } = await flowRequest("  Jane.Doe+Promo@Example.com ");

        expect(Object.fromEntries(createOptions.body)).toStrictEqual({ email_sha256: exampleCanonical, email_sha256_basic: exampleBasic });
      });

      test.each([
        ["the lookup says not to", { include_identifiers: false }],
        ["the lookup has no options", undefined],
        ["the lookup options are empty", {}],
        ["the flag isn't a boolean", { include_identifiers: "true" }],
      ])("sends no body and never reads the email when %s", async (_name, options) => {
        const api = createApi();
        const readEmail = jest.fn(() => "jane@example.com");
        Object.defineProperty(api.shopApi.buyerIdentity, "email", { get: () => ({ get current() { return readEmail(); } }) });
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([{ flow_url: createdFlowUrl, options }, {}])
          .mockResolvedValueOnce([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(2);
        expect(api.fetchResult.mock.calls[1]).toStrictEqual([createdFlowUrl, { setLoader: api.noop }]);
        expect(readEmail).toHaveBeenCalledTimes(0);
      });

      test("sends no body for a host with an integration id, which skips the shop lookup", async () => {
        const { api, url, options, createUrl, createOptions } = await flowRequest("jane@example.com", { integrationId: "place-id" });

        expect(url).toBe(generateFlowURL(api, "order_confirmation", "place-id"));
        expect(options).toStrictEqual({ setLoader: api.noop });
        expect(createUrl).toBe(createdFlowUrl);
        expect(createOptions).toStrictEqual({ setLoader: api.noop });
      });

      test("never reads the email for a host with an integration id", async () => {
        const api = createApi(true, { integrationId: "place-id" });
        const readEmail = jest.fn(() => "jane@example.com");
        Object.defineProperty(api.shopApi.buyerIdentity, "email", { get: () => ({ get current() { return readEmail(); } }) });
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([lookupResult(), {}])
          .mockResolvedValueOnce([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(2);
        expect(readEmail).toHaveBeenCalledTimes(0);
      });

      test.each([
        [undefined],
        [""],
        ["not-an-email"],
      ])("stays a GET with no body when the email is %p", async (email) => {
        const { api, url, options, createOptions } = await flowRequest(email);

        expect(url).toBe(generateFlowURL(api, "order_confirmation"));
        expect(options).toStrictEqual({ setLoader: api.noop });
        expect(createOptions).toStrictEqual({ setLoader: api.noop });
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test("stays a GET when reading the email throws, and reports nothing from the error", async () => {
        const api = createApi();
        Object.defineProperty(api.shopApi.buyerIdentity, "email", { get: () => { throw new Error("Unable to read jane@example.com"); } });
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([lookupResult(), {}])
          .mockResolvedValueOnce([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(2);
        expect(api.fetchResult.mock.calls[1]).toStrictEqual([createdFlowUrl, { setLoader: api.noop }]);
        expect(api.captureException).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledWith(new Error("Unable to build flow request body"));
        expect(api.captureException.mock.calls[0][0].message).toBe("Unable to build flow request body");
        expect(api.captureException.mock.calls[0]).toHaveLength(1);
      });

      test("still posts the hashes where the sandbox has no Web Crypto", async () => {
        const replaced = jest.replaceProperty(globalThis, "crypto", undefined);

        try {
          const { createOptions } = await flowRequest("  Jane.Doe+Promo@Gmail.com ");

          expect(Object.fromEntries(createOptions.body)).toStrictEqual({ email_sha256: gmailCanonical, email_sha256_basic: gmailBasic });
        } finally {
          replaced.restore();
        }
      });

      test("keeps the email and its hashes out of every URL and error report", async () => {
        const email = "Jane.Doe+Promo@Gmail.com";
        const api = createApi();
        api.shopApi.buyerIdentity.email = { current: email };
        const fetchFunction = jest.fn()
          .mockResolvedValueOnce({ ok: true, status: 200, json: async () => lookupResult() })
          .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ links: { next_offer: offerUrlBase } }) })
          .mockResolvedValueOnce({ ok: false, status: 500, statusText: "Server Error", url: offerUrlBase, json: jest.fn() });
        api.fetchFunction = fetchFunction;

        const result = await api.getInitialOffer("order_confirmation");

        expect(result).toBe(false);
        expect(fetchFunction).toHaveBeenCalledTimes(3);
        expect(fetchFunction.mock.calls.map(([, options]) => options.method)).toStrictEqual(["GET", "POST", "GET"]);
        expect(fetchFunction.mock.calls[0][1].body).toBeUndefined();
        expect(fetchFunction.mock.calls[2][1].body).toBeUndefined();

        const secrets = [email, email.toLowerCase(), "Jane.Doe", gmailCanonical, gmailBasic];
        const exposed = JSON.stringify([
          fetchFunction.mock.calls.map(([url]) => decodeURIComponent(url)),
          api.captureException.mock.calls,
        ]);
        expect(api.captureException).toHaveBeenCalledTimes(1);
        secrets.forEach((secret) => expect(exposed).not.toContain(secret));
      });

      test("keeps the hashes out of the report when the flow request fails", async () => {
        const api = createApi();
        api.shopApi.buyerIdentity.email = { current: "Jane.Doe+Promo@Gmail.com" };
        api.fetchFunction = jest.fn()
          .mockResolvedValueOnce({ ok: true, status: 200, json: async () => lookupResult() })
          .mockResolvedValueOnce({ ok: false, status: 500, statusText: "Server Error", url: createdFlowUrl, json: jest.fn() });

        const result = await api.getInitialOffer("order_confirmation");

        expect(result).toBe(false);
        expect(api.fetchFunction.mock.calls[1][1].method).toBe("POST");
        expect(api.captureException).toHaveBeenCalledTimes(1);
        const reported = JSON.stringify(api.captureException.mock.calls);
        expect(reported).not.toContain(gmailCanonical);
        expect(reported).not.toContain(gmailBasic);
        expect(reported).not.toContain("Promo");
      });
    });

    describe("privacy params", () => {
      const privacyKeys = ["vca", "ala", "vcm", "alm", "vcp", "alp", "vcs", "als", "sdr", "ssb"];

      const customerPrivacy = (overrides = {}) => ({
        current: {
          visitorConsent: { analytics: true, marketing: false, preferences: undefined },
          allowedProcessing: { analytics: true, marketing: true, preferences: false, saleOfData: true },
          saleOfDataRegion: false,
          shouldShowBanner: true,
          ...overrides,
        },
      });

      const privacyParams = (url) => {
        const params = new URL(url).searchParams;
        return Object.fromEntries(privacyKeys.filter((key) => params.has(key)).map((key) => [key, params.get(key)]));
      };

      const flowPrivacyParams = async (privacy, { integrationId = null } = {}) => {
        const api = createApi(true, { integrationId });
        api.shopApi.customerPrivacy = privacy;
        api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");

        return { api, params: privacyParams(api.fetchResult.mock.calls[0][0]) };
      };

      test("sends each flag as t, f, or u when the shopper hasn't decided", async () => {
        const { api, params } = await flowPrivacyParams(customerPrivacy());

        expect(params).toStrictEqual({
          vca: "t", vcm: "f", vcp: "u", vcs: "u",
          ala: "t", alm: "t", alp: "f", als: "t",
          sdr: "f", ssb: "t",
        });
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test("sends them for a host with an integration id too", async () => {
        const { params } = await flowPrivacyParams(customerPrivacy(), { integrationId: "place-id" });

        expect(Object.keys(params)).toHaveLength(privacyKeys.length);
      });

      test("sends u for anything Shopify leaves out", async () => {
        const { params } = await flowPrivacyParams({ current: {} });

        expect(params).toStrictEqual(Object.fromEntries(privacyKeys.map((key) => [key, "u"])));
      });

      test.each([
        [undefined],
        [{}],
        [{ current: null }],
      ])("sends none when customer privacy is %p", async (privacy) => {
        const { api, params } = await flowPrivacyParams(privacy);

        expect(params).toStrictEqual({});
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test("still requests the flow when reading customer privacy throws", async () => {
        const api = createApi();
        Object.defineProperty(api.shopApi, "customerPrivacy", { get: () => { throw new Error("No access"); } });
        api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(1);
        expect(privacyParams(api.fetchResult.mock.calls[0][0])).toStrictEqual({});
        expect(api.captureException).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledWith(new Error("No access"), { extra: { message: "Unable to get customer privacy information" } });
      });

      test("sends none when a flag read partway through throws", async () => {
        const api = createApi();
        const privacy = customerPrivacy();
        Object.defineProperty(privacy.current, "shouldShowBanner", { get: () => { throw new Error("No access"); } });
        api.shopApi.customerPrivacy = privacy;
        api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(1);
        expect(privacyParams(api.fetchResult.mock.calls[0][0])).toStrictEqual({});
        expect(api.captureException).toHaveBeenCalledTimes(1);
      });

      test("leaves them off offer requests", async () => {
        const api = createApi();
        api.shopApi.customerPrivacy = customerPrivacy();
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([{ links: { next_offer: offerUrlBase } }, {}])
          .mockResolvedValueOnce([null, {}]);

        await api.getInitialOffer("order_confirmation");

        expect(api.fetchResult).toHaveBeenCalledTimes(2);
        expect(Object.keys(privacyParams(api.fetchResult.mock.calls[0][0]))).toHaveLength(privacyKeys.length);
        expect(privacyParams(api.fetchResult.mock.calls[1][0])).toStrictEqual({});
      });

      describe("shopper identifiers", () => {
        const createdFlowUrl = "https://api.uptick.com/v1/places/place-id/flows/new?placement=order_confirmation";
        const offerPath = new URL(offerUrlBase).pathname;

        // Runs the shop lookup, the flow-creating request, the first offer and a next offer, and returns every request.
        const shopperRequests = async (applyPrivacy) => {
          const api = createApi();
          const readEmail = jest.fn(() => "jane@example.com");
          Object.defineProperty(api.shopApi.buyerIdentity, "email", { get: () => ({ get current() { return readEmail(); } }) });
          applyPrivacy(api.shopApi);
          api.fetchResult = jest.fn()
            .mockResolvedValueOnce([{ flow_url: createdFlowUrl, options: { include_identifiers: true } }, {}])
            .mockResolvedValueOnce([{ links: { next_offer: offerUrlBase } }, {}])
            .mockResolvedValue([null, {}]);

          await api.getInitialOffer("order_confirmation");
          await api.getNextOffer(offerUrlBase);

          expect(api.fetchResult).toHaveBeenCalledTimes(4);
          const [lookup, create, offer, nextOffer] = api.fetchResult.mock.calls;
          expect(create[0]).toBe(createdFlowUrl);
          expect(new URL(offer[0]).pathname).toBe(offerPath);
          expect(new URL(nextOffer[0]).pathname).toBe(offerPath);
          return { api, readEmail, lookup, create, offer, nextOffer };
        };

        const expectWithheld = ({ api, readEmail, lookup, create, offer, nextOffer }) => {
          [lookup, offer, nextOffer].forEach(([url]) => {
            const params = new URL(url).searchParams;
            expect(params.has("customer_id")).toBe(false);
            expect(params.get("shop_id")).toBe(api.shopApi.shop.id);
            expect(params.get("first_name")).toBe(api.shopApi.shippingAddress.current.firstName);
          });
          expect(create).toStrictEqual([createdFlowUrl, { setLoader: api.noop }]);
          expect(readEmail).toHaveBeenCalledTimes(0);
        };

        const expectSent = ({ api, readEmail, lookup, create, offer, nextOffer }) => {
          const customerId = api.shopApi.buyerIdentity.customer.current.id;
          [lookup, offer, nextOffer].forEach(([url]) => expect(new URL(url).searchParams.get("customer_id")).toBe(customerId));
          expect(create[1].method).toBe("POST");
          expect([...create[1].body.keys()]).toStrictEqual(["email_sha256"]);
          expect(readEmail).toHaveBeenCalledTimes(1);
        };

        test("sends customer_id on every request and posts the email hashes when Shopify allows marketing and the sale of data", async () => {
          // The shopper's own choice differs from what Shopify allows, and only the allowed flags count.
          const requests = await shopperRequests((shopApi) => { shopApi.customerPrivacy = customerPrivacy(); });

          expectSent(requests);
          expect(Object.keys(privacyParams(requests.lookup[0]))).toHaveLength(privacyKeys.length);
          expect(requests.api.captureException).toHaveBeenCalledTimes(0);
        });

        test.each([
          ["marketing is false, even with the shopper's consent", { visitorConsent: { marketing: true, saleOfData: true }, allowedProcessing: { marketing: false, saleOfData: true } }],
          ["sale of data is false", { allowedProcessing: { marketing: true, saleOfData: false } }],
          ["both are false", { allowedProcessing: { marketing: false, saleOfData: false } }],
          ["marketing is false and sale of data is undefined", { allowedProcessing: { marketing: false } }],
          ["sale of data is false and marketing is undefined", { allowedProcessing: { saleOfData: false } }],
        ])("withholds the identifiers but still sends the privacy flags when %s", async (_name, overrides) => {
          const requests = await shopperRequests((shopApi) => { shopApi.customerPrivacy = customerPrivacy(overrides); });

          expectWithheld(requests);
          expect(Object.keys(privacyParams(requests.lookup[0]))).toHaveLength(privacyKeys.length);
          expect(requests.api.captureException).toHaveBeenCalledTimes(0);
        });

        // Only an explicit false withholds: a flag Shopify didn't report is unknown, not a refusal.
        test.each([
          ["marketing is undefined", { allowedProcessing: { saleOfData: true } }],
          ["sale of data is undefined", { allowedProcessing: { marketing: true } }],
          ["sale of data is the string \"false\"", { allowedProcessing: { marketing: true, saleOfData: "false" } }],
          ["marketing is 0", { allowedProcessing: { marketing: 0, saleOfData: true } }],
          ["allowedProcessing is missing", { allowedProcessing: undefined }],
        ])("sends the identifiers and the privacy flags when %s", async (_name, overrides) => {
          const requests = await shopperRequests((shopApi) => { shopApi.customerPrivacy = customerPrivacy(overrides); });

          expectSent(requests);
          expect(Object.keys(privacyParams(requests.lookup[0]))).toHaveLength(privacyKeys.length);
          expect(requests.api.captureException).toHaveBeenCalledTimes(0);
        });

        test.each([
          [undefined],
          [{}],
          [{ current: null }],
        ])("sends the identifiers when customer privacy is %p", async (privacy) => {
          const requests = await shopperRequests((shopApi) => { shopApi.customerPrivacy = privacy; });

          expectSent(requests);
          expect(privacyParams(requests.lookup[0])).toStrictEqual({});
          expect(requests.api.captureException).toHaveBeenCalledTimes(0);
        });

        test.each([
          ["customer privacy", (shopApi) => {
            Object.defineProperty(shopApi, "customerPrivacy", { get: () => { throw new Error("No access"); } });
          }],
          ["the marketing flag", (shopApi) => {
            const privacy = customerPrivacy();
            Object.defineProperty(privacy.current.allowedProcessing, "marketing", { get: () => { throw new Error("No access"); } });
            shopApi.customerPrivacy = privacy;
          }],
        ])("sends the identifiers when reading %s throws, and reports it once from the flow request", async (_name, applyPrivacy) => {
          const requests = await shopperRequests(applyPrivacy);

          expectSent(requests);
          expect(privacyParams(requests.lookup[0])).toStrictEqual({});
          expect(requests.api.captureException).toHaveBeenCalledTimes(1);
          expect(requests.api.captureException).toHaveBeenCalledWith(new Error("No access"), { extra: { message: "Unable to get customer privacy information" } });
        });
      });
    });

    describe("discount param", () => {
      const flowDiscountParam = async (discountApi) => {
        const api = createApi();
        Object.assign(api.shopApi, { discountCodes: undefined, discountAllocations: undefined, lines: undefined }, discountApi);
        api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");

        return new URL(api.fetchResult.mock.calls[0][0]).searchParams.get("discount");
      };

      test("is true for a discount code", async () => {
        expect(await flowDiscountParam({ discountCodes: { current: [{ code: "TEN_PERCENT" }] } })).toBe("true");
      });

      test("is true for an automatic order discount", async () => {
        expect(await flowDiscountParam({ discountAllocations: { current: [{ title: "Sale" }] } })).toBe("true");
      });

      test("is true for a line item discount", async () => {
        const lines = { current: [{ discountAllocations: [] }, { discountAllocations: [{ title: "Sale" }] }] };
        expect(await flowDiscountParam({ lines })).toBe("true");
      });

      test("is false when the order has no discounts", async () => {
        expect(await flowDiscountParam({ discountCodes: { current: [] }, discountAllocations: { current: [] }, lines: { current: [{ discountAllocations: [] }] } })).toBe("false");
      });

      test("is omitted when Shopify exposes no discount data", async () => {
        expect(await flowDiscountParam({})).toBeNull();
      });

      test("is omitted and reported when reading discounts throws, without dropping the params after it", async () => {
        const api = createApi();
        Object.defineProperty(api.shopApi, "discountCodes", { get: () => { throw new Error("Discounts unavailable"); } });
        api.fetchResult = jest.fn().mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");

        const url = new URL(api.fetchResult.mock.calls[0][0]);
        expect(url.searchParams.get("discount")).toBeNull();
        expect(url.searchParams.get("customer_id")).toBe(String(api.shopApi.buyerIdentity.customer.current.id));
        expect(url.searchParams.get("zip")).toBe(api.shopApi.shippingAddress.current.zip);
        expect(api.captureException).toHaveBeenCalledWith(expect.any(Error), { extra: { message: "Unable to read order discounts" } });
      });
    });

    describe("cpc param", () => {
      const capabilityList = ["api_access", "network_access", "collect_buyer_consent.customer_privacy"];
      const offerPath = new URL(offerUrlBase).pathname;

      // Runs the flow request, the first offer and a next offer, and returns the params of each.
      const capabilityRequests = async (applyCapabilities) => {
        const api = createApi();
        applyCapabilities(api.shopApi);
        api.fetchResult = jest.fn()
          .mockResolvedValueOnce([{ links: { next_offer: offerUrlBase } }, {}])
          .mockResolvedValue([null, {}]);

        await api.getInitialOffer("order_confirmation");
        await api.getNextOffer(offerUrlBase);

        expect(api.fetchResult).toHaveBeenCalledTimes(3);
        const urls = api.fetchResult.mock.calls.map(([url]) => new URL(url));
        expect(urls[0].pathname).toBe(new URL(api.flowURL).pathname);
        expect(urls[1].pathname).toBe(offerPath);
        expect(urls[2].pathname).toBe(offerPath);
        return { api, params: urls.map((url) => url.searchParams) };
      };

      test.each([
        ["value", { value: capabilityList }],
        ["current when there is no value", { current: capabilityList }],
        ["a list with only that capability", { value: ["collect_buyer_consent.customer_privacy"] }],
      ])("is t on flow and offer requests when the customer privacy capability is in %s", async (_name, signal) => {
        const { api, params } = await capabilityRequests((shopApi) => { shopApi.extension.capabilities = signal; });

        params.forEach((param) => {
          expect(param.get("cpc")).toBe("t");
          expect(param.has("shop_capabilities")).toBe(false);
        });
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test.each([
        ["the capability is not in the list", (shopApi) => { shopApi.extension.capabilities = { value: ["api_access", "network_access"] }; }],
        ["value lacks the capability, even when current has it", (shopApi) => { shopApi.extension.capabilities = { value: ["network_access", "api_access"], current: capabilityList }; }],
        ["only a similarly named capability is present", (shopApi) => { shopApi.extension.capabilities = { value: ["collect_buyer_consent.sms_marketing"] }; }],
        ["the list is empty", (shopApi) => { shopApi.extension.capabilities = { value: [] }; }],
        ["capabilities is missing", (shopApi) => { delete shopApi.extension.capabilities; }],
        ["capabilities is undefined", (shopApi) => { shopApi.extension.capabilities = undefined; }],
        ["capabilities is null", (shopApi) => { shopApi.extension.capabilities = null; }],
        ["value and current are both undefined", (shopApi) => { shopApi.extension.capabilities = { value: undefined, current: undefined }; }],
        ["extension is missing", (shopApi) => { delete shopApi.extension; }],
        ["the value is not an array", (shopApi) => { shopApi.extension.capabilities = { value: "collect_buyer_consent.customer_privacy" }; }],
        ["the signal is not an object", (shopApi) => { shopApi.extension.capabilities = ["collect_buyer_consent.customer_privacy"]; }],
      ])("is omitted when %s", async (_name, applyCapabilities) => {
        const { api, params } = await capabilityRequests(applyCapabilities);

        params.forEach((param) => {
          expect(param.has("cpc")).toBe(false);
          expect(param.get("shop_id")).toBe(api.shopApi.shop.id);
        });
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test.each([
        ["capabilities", (shopApi) => {
          Object.defineProperty(shopApi.extension, "capabilities", { get: () => { throw new Error("Capabilities unavailable"); } });
        }],
        ["the signal value", (shopApi) => {
          shopApi.extension.capabilities = { get value() { throw new Error("Capabilities unavailable"); } };
        }],
      ])("is omitted and reported when reading %s throws, without dropping the other params or the request", async (_name, applyCapabilities) => {
        const { api, params } = await capabilityRequests(applyCapabilities);

        params.forEach((param) => {
          expect(param.has("cpc")).toBe(false);
          expect(param.get("shop_api_version")).toBe(api.shopApi.extension.apiVersion);
          expect(param.get("customer_id")).toBe(api.shopApi.buyerIdentity.customer.current.id);
        });
        // Once per request, like a discount read that throws.
        expect(api.captureException).toHaveBeenCalledTimes(3);
        api.captureException.mock.calls.forEach((call) => {
          expect(call).toStrictEqual([new Error("Capabilities unavailable"), { extra: { message: "Unable to read extension capabilities" } }]);
        });
      });

      test("is still sent when shopper identifiers are withheld", async () => {
        const { api, params } = await capabilityRequests((shopApi) => {
          shopApi.customerPrivacy.current.allowedProcessing.marketing = false;
        });

        params.forEach((param) => {
          expect(param.get("cpc")).toBe("t");
          expect(param.has("customer_id")).toBe(false);
        });
        expect(api.captureException).toHaveBeenCalledTimes(0);
      });

      test.each([
        ["the customer", "buyerIdentity"],
        ["the shipping address", "shippingAddress"],
      ])("is still sent, with the other extension params, when reading %s throws", async (_name, property) => {
        const { api, params } = await capabilityRequests((shopApi) => {
          Object.defineProperty(shopApi, property, { get: () => { throw new Error("Protected customer data"); } });
        });

        params.forEach((param) => {
          expect(param.get("cpc")).toBe("t");
          expect(param.get("shop_target")).toBe(api.shopApi.extension.target);
          expect(param.get("shop_script_version")).toBe(api.shopApi.extension.version);
          expect(param.get("shop_api_version")).toBe(api.shopApi.extension.apiVersion);
          expect(param.has("zip")).toBe(false);
        });
        expect(api.captureException).toHaveBeenCalledTimes(3);
        api.captureException.mock.calls.forEach((call) => {
          expect(call).toStrictEqual([new Error("Protected customer data"), { extra: { message: "Unable to get shop api information" } }]);
        });
      });
    });

    test("if placement is disabled returns with expected warning", async () => {
      const api = createApi();
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: "Unprocessable Content",
        url: generateFlowURL(api, "order_confirmation"),
        type: "cors",
        redirected: false,
        json: () => Promise.resolve({
          errors: [
            {
              title: "Integration placement disabled",
              code: "placement_disabled",
            },
          ],
        }),
      });

      const result = await api.getInitialOffer("order_confirmation");

      expect(result).toBe(false);
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);
      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Integration placement disabled (placement_disabled).");
    });

    test("if links is empty returns", async () => {
      const returnResult = {
        links: {}
      };

      const api = createApi();
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getInitialOffer("order_confirmation");

      expect(result).toBe(false);
      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateFlowURL(api, "order_confirmation"), fetchResultOptions({ setLoader: api.noop }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Flow did not contain first offer.");
    });

    test("if flow response is valid calls getOfferBase", async () => {
      const api = createApi();
      const returnResult = {
        links: {
          next_offer: "flow_url"
        }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);
      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");

      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe("offer");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateFlowURL(api, "order_confirmation"), fetchResultOptions({ setLoader: api.noop }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);
      expect(api.getOfferBase).toHaveBeenCalledTimes(1);

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("uses billing address as a backup if shipping is missing", async () => {
      const api = createApi(true, { includeShippingAddress: false });
      expect(api.shopApi.shippingAddress).toBeUndefined();
      expect(api.shopApi.billingAddress).toBeDefined();

      const returnResult = {
        links: {
          next_offer: "flow_url"
        }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);
      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");

      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe("offer");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateFlowURL(api, "order_confirmation"), fetchResultOptions({ setLoader: api.noop }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);
      expect(api.getOfferBase).toHaveBeenCalledTimes(1);

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("handles flow_url response with two-step fetch", async () => {
      const api = createApi();
      const flowUrlResponse = {
        flow_url: "https://api.uptick.com/v1/places/place-id/flows/flow-id?param=value"
      };
      const flowResult = {
        links: {
          next_offer: "offer_url"
        }
      };
      jest.spyOn(api, "fetchResult")
        .mockImplementationOnce(() => fetchTuple(flowUrlResponse))
        .mockImplementationOnce(() => fetchTuple(flowResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);
      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");

      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe("offer");

      expect(api.fetchResult).toHaveBeenCalledTimes(2);
      expect(api.fetchResult).toHaveBeenNthCalledWith(1, generateFlowURL(api, "order_confirmation"), fetchResultOptions({ setLoader: api.noop }));
      expect(api.fetchResult).toHaveBeenNthCalledWith(2, flowUrlResponse.flow_url, fetchResultOptions({ setLoader: api.noop }));

      expect(api.getOfferBase).toHaveBeenCalledTimes(1);
      expect(api.getOfferBase).toHaveBeenCalledWith("offer_url", { setLoader: api.noop });

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("rejects double flow_url redirect", async () => {
      const api = createApi();
      const flowUrlResponse1 = {
        flow_url: "https://api.uptick.com/v1/places/place-id/flows/flow-id?param=value"
      };
      const flowUrlResponse2 = {
        flow_url: "https://api.uptick.com/v1/places/place-id/flows/flow-id?param=other"
      };
      jest.spyOn(api, "fetchResult")
        .mockImplementationOnce(() => fetchTuple(flowUrlResponse1))
        .mockImplementationOnce(() => fetchTuple(flowUrlResponse2));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(
        new Error("Unexpected second flow_url redirect."),
        expect.objectContaining({ extra: { flow_url: flowUrlResponse2.flow_url } })
      );
    });

    test("with integrationID if flow response is valid calls getOfferBase", async () => {
      const api = createApi(true, { integrationId: "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" });
      const returnResult = {
        links: {
          next_offer: "flow_url"
        }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);
      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");

      const result = await api.getInitialOffer("order_confirmation");
      expect(result).toBe("offer");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateFlowURL(api, "order_confirmation", "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE"), fetchResultOptions({ setLoader: api.noop }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);
      expect(api.getOfferBase).toHaveBeenCalledTimes(1);

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    // test("if set with custom flowURL", async () => {
    //   // Initialize bare minimum
    //   let shopApi = {
    //     shop: { // domain is minimum needed
    //       myshopifyDomain: "shop.shopify.com"
    //     }
    //   };
    //   let api = new Api({ flowURL: "https://api.uptick.test/places/flows/shopify" });
    //   api.setup({ shopApi, setLoading: jest.fn((x) => x) });

    //   // These are all the same for test or development
    //   expect(api.flowURL).toBe("https://api.uptick.test/places/flows/shopify");

    //   // Check flow url
    //   jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(null));
    //   await api.getInitialOffer("order_confirmation");

    //   expect(api.fetchResult).toHaveBeenCalledWith("https://api.uptick.test/places/flows/shopify?api_versions%5B%5D=v1&placement=order_confirmation&shop_myshopify_domain=shop.shopify.com", { setLoader: api.setLoading });
    // });

  });

  describe("getNextOffer", () => {
    test("if shopApi is null returns", async () => {
      const api = new Api({ captureException: jest.fn((x) => x) });
      api.setup({ setLoading: jest.fn((x) => x) });
      const result = await api.getNextOffer("reject_url");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("Shop API is required."));
    });

    test("if flow is null returns", async () => {
      const api = createApi();
      const result = await api.getNextOffer("reject_url");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("getInitialOffer was not called first or wasn't successful."));
    });

    test("if rejectUrl is blank returns", async () => {
      const api = createApi();
      api.flow = true;
      const result = await api.getNextOffer("");
      expect(result).toBe(false);

      expect(api.setLoading).toHaveBeenCalledTimes(0);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(new Error("Next offer URL is required."));
    });

    test("will successfully call getOfferBase", async () => {
      const api = createApi();
      api.flow = true;

      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getNextOffer("reject_url");
      expect(result).toBe("offer");

      expect(api.getOfferBase).toHaveBeenCalledTimes(1);
      expect(api.getOfferBase).toHaveBeenCalledWith("reject_url", { method: "POST", setLoader: api.setLoading });

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("will successfully call getOfferBase with new offer url", async () => {
      const api = createApi();
      api.flow = true;

      jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getNextOffer("something/offers/new?event_id=event-id&index=0");
      expect(result).toBe("offer");

      expect(api.getOfferBase).toHaveBeenCalledTimes(1);
      expect(api.getOfferBase).toHaveBeenCalledWith("something/offers/new?event_id=event-id&index=0", { method: "GET", setLoader: api.setLoading });

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });
  });

  describe("getOfferBase", () => {
    test("if offer is null returns", async () => {
      const api = createApi(false);
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(null));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Unable to get offer result was null.");
    });

    test("if offer placement is disabled returns with expected warning", async () => {
      const api = createApi(false);
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(null, {
        code: "placement_disabled",
        title: "Integration placement disabled",
      }));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Integration placement disabled (placement_disabled).");
    });

    test("if offer data is null returns", async () => {
      const api = createApi(false);
      let returnResult = {
        data: null
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Unable to get offer, no data was present.");
    });

    test("if offer data is empty returns, no more offers available", async () => {
      const api = createApi(false);
      let returnResult = {
        data: []
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("if offer has no children returns", async () => {
      const api = createApi();
      const returnResult = {
        data: [{
          type: "offer"
        }]
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(0);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Offer contained no data.");
    });

    test("handles next_offer_url response from reject endpoint with two-step fetch", async () => {
      const rejectUrlBase = "https://api.uptick.com/evt/flows/flow-id/events/event-id/reject";
      const nextOfferUrl = "https://api.uptick.com/v1/places/place-id/flows/flow-id/offers/new?event_id=event-id&index=1";

      const api = createApi();
      const rejectResponse = {
        next_offer_url: nextOfferUrl
      };
      const offerResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };

      jest.spyOn(api, "fetchResult")
        .mockImplementationOnce(() => fetchTuple(rejectResponse))
        .mockImplementationOnce(() => fetchTuple(offerResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(rejectUrlBase, { method: "POST", setLoader: api.setLoading });

      expect(result.type).toBe("offer");
      expect(result.children[0].something).toBe(true);

      expect(api.fetchResult).toHaveBeenCalledTimes(2);

      // First call should have no_redirect=1 and method POST
      const firstCallUrl = new URL(api.fetchResult.mock.calls[0][0]);
      expect(firstCallUrl.searchParams.get("no_redirect")).toBe("1");
      expect(api.fetchResult.mock.calls[0][1].method).toBe("POST");

      // Second call should be to the next_offer_url (with shop params added), method undefined (GET)
      const secondCallUrl = api.fetchResult.mock.calls[1][0];
      expect(secondCallUrl).toContain("places/place-id/flows/flow-id/offers/new");
      expect(api.fetchResult.mock.calls[1][1].method).toBeUndefined();

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("stops following next_offer_url redirects after MAX_REDIRECTS", async () => {
      const api = createApi();
      const redirectResponse = {
        next_offer_url: "https://api.uptick.com/v1/places/place-id/flows/flow-id/offers/new?index=1"
      };

      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(redirectResponse));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result).toBe(false);

      // 1 initial + 2 redirects + 1 blocked = 3 fetches before guard triggers on 4th call
      expect(api.fetchResult).toHaveBeenCalledTimes(3);
      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(
        new Error("Maximum offer redirects exceeded."),
        expect.objectContaining({ extra: expect.objectContaining({ _redirectCount: 3 }) })
      );
    });

    test("if v1 data is type offer sets correctly", async () => {
      const api = createApi();
      const returnResult = {
        data: [{
          type: "offer",
          children: [{
            something: true
          }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result.type).toBe("offer");
      expect(result.children).toStrictEqual([{ something: true }]);
      expect(result.links).toStrictEqual(returnResult.links);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(1);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("if v2 data is type offer sets correctly", async () => {
      const api = createApi();
      const returnResult = {
        data: [{
          type: "offer",
          children: [{
            something: true
          }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result.type).toBe("offer");
      expect(result.children).toStrictEqual([{ something: true }]);
      expect(result.links).toStrictEqual(returnResult.links);

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(generateOfferURL(api), fetchResultOptions({ method: "GET", setLoader: api.setLoading }));

      expect(api.offerViewedEvent).toHaveBeenCalledTimes(1);

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("excludes customer_id when buyerIdentity is missing", async () => {
      const api = createApi();
      delete api.shopApi.buyerIdentity;

      const returnResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });

      const calledUrl = new URL(api.fetchResult.mock.calls[0][0]);
      expect(calledUrl.searchParams.has("customer_id")).toBe(false);
      expect(calledUrl.searchParams.has("shop_id")).toBe(true);

      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("includes customer_id when buyerIdentity is present", async () => {
      const api = createApi();

      const returnResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });

      const calledUrl = new URL(api.fetchResult.mock.calls[0][0]);
      expect(calledUrl.searchParams.get("customer_id")).toBe("gid://shopify/Customer/8610705670358");

      expect(api.captureException).toHaveBeenCalledTimes(0);
      expect(api.captureWarning).toHaveBeenCalledTimes(0);
    });

    test("catches offerViewedEvent rejection in fire-and-forget path", async () => {
      const api = createApi();
      const returnResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };
      const viewError = new Error("Event send failed");
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockRejectedValue(viewError);

      const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });
      expect(result.type).toBe("offer");

      // Flush microtasks so the .catch() handler runs
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(viewError, { extra: { message: "Unhandled error in offerViewedEvent" } });
    });

  });

  describe("offerViewedEvent", () => {
    test("sends event", async () => {
      const api = createApi({ captureException: jest.fn((x) => x) });
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple("result"));
      jest.spyOn(api, "getTimeStamp").mockImplementation(() => "timestamp1234");

      global.navigator = {
        language: "en-US",
        userAgent: "Chrome"
      };

      const offerResult = {
        data: [],
        links: {
          flow: "https://api.uptick.com/v1/places/integrationId1234/flows/727e2041-95dd-4ee9-887d-c702e0cf5cd1",
          offer_event: "https://api.uptick.com/v1/places/60b1add2-e873-453f-85a6-96fab0fa0b72/flows/2826f470-eab6-4615-a6e3-59ca43ac0502/events?eid=f7a5b7ac-2e41-4e16-882f-82a38d9c3902&offer_id=119&offer_index=0"
        }
      };

      const result = await api.offerViewedEvent(offerResult);
      expect(result).toBe("result");

      let url = new URL(offerResult.links.offer_event);
      url.searchParams.append("ev", "offer_viewed");
      url.searchParams.append("ts", "timestamp1234");
      url.searchParams.append("dl", "https://shop.shopify.com");
      url.searchParams.append("rl", "https://shop.shopify.com");
      url.searchParams.append("de", "en-US");
      url.searchParams.append("ua", "Chrome");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);
      expect(api.fetchResult).toHaveBeenCalledWith(url.toString(), {
        method: "POST",
        setLoader: api.noop,
        parseJson: false,
        captureContext: {
          level: "warning",
          extra: {
            non_blocking: true,
            telemetry_event: "offer_viewed",
          },
          tags: {
            "uptick.non_blocking": "true",
            "uptick.request_importance": "telemetry",
            "uptick.telemetry_event": "offer_viewed",
          },
        },
        captureFailureSampleRate: 0.1,
      });

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
    });

    test("sends event without options", async () => {
      const options = {
        app_id: "test_app_456",
        tracking_param: "tracking_value"
      };

      const api = createApi(true, { options });
      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple("result"));
      jest.spyOn(api, "getTimeStamp").mockImplementation(() => "timestamp1234");

      global.navigator = {
        language: "en-US",
        userAgent: "Chrome"
      };

      const offerResult = {
        data: [],
        links: {
          flow: "https://api.uptick.com/v1/places/integrationId1234/flows/727e2041-95dd-4ee9-887d-c702e0cf5cd1",
          offer_event: "https://api.uptick.com/v1/places/60b1add2-e873-453f-85a6-96fab0fa0b72/flows/2826f470-eab6-4615-a6e3-59ca43ac0502/events?eid=f7a5b7ac-2e41-4e16-882f-82a38d9c3902&offer_id=119&offer_index=0"
        }
      };

      const result = await api.offerViewedEvent(offerResult);
      expect(result).toBe("result");

      expect(api.fetchResult).toHaveBeenCalledTimes(1);

      const calledUrl = api.fetchResult.mock.calls[0][0];
      const url = new URL(calledUrl);

      // Check that options are not included
      expect(url.searchParams.has("app_id")).toBe(false);
      expect(url.searchParams.has("tracking_param")).toBe(false);

      // Check that other standard params are still there
      expect(url.searchParams.get("ev")).toBe("offer_viewed");
      expect(url.searchParams.get("ts")).toBe("timestamp1234");
      expect(url.searchParams.get("dl")).toBe("https://shop.shopify.com");
      expect(url.searchParams.get("rl")).toBe("https://shop.shopify.com");
      expect(url.searchParams.get("de")).toBe("en-US");
      expect(url.searchParams.get("ua")).toBe("Chrome");

      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
    });

    test("reports missing offer_event link", async () => {
      const api = createApi();
      const offerResult = { links: {} };

      await api.offerViewedEvent(offerResult);

      expect(api.captureWarning).toHaveBeenCalledTimes(1);
      expect(api.captureWarning).toHaveBeenCalledWith("Unable to find offer event link from offer.");
    });

    test("samples unexpected telemetry rejections without blocking", async () => {
      const api = createApi();
      const fetchError = new Error("Network failure");
      jest.spyOn(api, "fetchResult").mockRejectedValue(fetchError);
      const random = jest.spyOn(Math, "random").mockReturnValue(0.05);

      const offerResult = {
        links: {
          offer_event: "https://api.uptick.com/v1/places/place-id/flows/flow-id/events?eid=event-id"
        }
      };

      try {
        await api.offerViewedEvent(offerResult);

        expect(api.captureException).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledWith(fetchError, {
          message: "Offer viewed event failed:",
          level: "warning",
          extra: {
            non_blocking: true,
            telemetry_event: "offer_viewed",
          },
          tags: {
            "uptick.non_blocking": "true",
            "uptick.request_importance": "telemetry",
            "uptick.telemetry_event": "offer_viewed",
          },
        });
      } finally {
        random.mockRestore();
      }
    });

    test("samples out offer viewed fetch failures", async() => {
      global.fetch = jest.fn().mockRejectedValue(new TypeError("Sampled out"));
      const random = jest.spyOn(Math, "random").mockReturnValue(0.5);

      const api = createApi();
      const offerResult = {
        links: {
          offer_event: "https://api.uptick.com/v1/places/place-id/flows/flow-id/events?eid=event-id"
        }
      };

      try {
        const result = await api.offerViewedEvent(offerResult);

        expect(result).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledTimes(0);
      } finally {
        random.mockRestore();
      }
    });
  });

  describe("fetchResult", () => {
    test("identifies expected empty result codes", () => {
      const api = createApi();

      [
        "placement_disabled",
        "site_blocked",
        "flow_expired",
      ].forEach((code) => {
        expect(api.isExpectedEmptyFetchResult({ code })).toBe(true);
      });

      expect(api.fetchResultWarningMessage({
        code: "site_blocked",
        title: "Publisher site is blocked",
      })).toBe("Publisher site is blocked (site_blocked).");

      expect(api.isExpectedEmptyFetchResult({ code: "other_error" })).toBe(false);
      expect(api.fetchResultWarningMessage({ code: "other_error" })).toBeNull();
    });

    test("fetches correctly", async () => {
      global.fetch = jest.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve({ test: 100 }),
        }),
      );

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com", {
        method: "POST",
        setLoader: api.setLoading
      });

      expect(result).toStrictEqual({ test: 100 });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(fetchUrl("https://www.test.com"), fetchOptions("POST"));

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.setLoading.mock.calls[0][0]).toBe(true);
      expect(api.setLoading.mock.calls[1][0]).toBe(false);

      expect(api.captureException).toHaveBeenCalledTimes(0);
    });

    test("uses noop loader when setLoader is omitted", async() => {
      global.fetch = jest.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve({ test: 100 }),
        }),
      );

      const api = createApi();

      const [result] = await api.fetchResult("https://www.test.com");

      expect(result).toStrictEqual({ test: 100 });
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(fetchUrl("https://www.test.com"), fetchOptions("GET"));
      expect(api.setLoading).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(0);
    });

    test("handles error", async() => {
      global.fetch = jest.fn(() =>
        Promise.resolve({
          json: () => Promise.reject("failed"),
        }),
      );

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com", {
        method: "POST",
        setLoader: api.setLoading
      });

      expect(result).toBeNull();

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(fetchUrl("https://www.test.com"), fetchOptions("POST"));

      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.setLoading.mock.calls[0][0]).toBe(true);
      expect(api.setLoading.mock.calls[1][0]).toBe(false);

      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith("failed", {
        message: "Fetch failed:",
        extra: expect.objectContaining({
          url: "https://www.test.com/",
          method: "POST",
          parse_json: true,
          request_phase: "parse_json",
          request_type: "unknown",
          url_integration_type: integrationType,
          url_integration_version: integrationVersion,
          url_host: "www.test.com",
          url_origin: "https://www.test.com",
          url_path: "/",
        }),
        tags: expect.objectContaining({
          "uptick.fetch_error": "string",
          "uptick.fetch_host": "www.test.com",
          "uptick.request_phase": "parse_json",
          "uptick.request_type": "unknown",
        }),
        contexts: expect.objectContaining({
          fetch_request: expect.objectContaining({
            method: "POST",
            parse_json: true,
            phase: "parse_json",
            request_type: "unknown",
            url_integration_type: integrationType,
            url_integration_version: integrationVersion,
            url_host: "www.test.com",
          }),
        }),
      });
    });

    test("does not retry GET fetch failures", async() => {
      const error = new TypeError("Load failed");
      global.fetch = jest.fn()
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ test: 100 }),
        });

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com", {
        setLoader: api.setLoading,
      });

      expect(result).toBeNull();
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith(fetchUrl("https://www.test.com"), fetchOptions("GET"));
      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.setLoading.mock.calls[0][0]).toBe(true);
      expect(api.setLoading.mock.calls[1][0]).toBe(false);
      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException.mock.calls[0][0]).toBe(error);
    });

    test("captures GET fetch failures immediately", async() => {
      const error = new TypeError("Load failed");
      const restoreVisibility = setDocumentVisibility({
        visibilityState: "visible",
        hidden: false,
      });
      global.fetch = jest.fn().mockRejectedValue(error);

      const api = createApi({ captureException: jest.fn((x) => x) });

      try {
        const [result] = await api.fetchResult("https://www.test.com", {
          setLoader: api.setLoading,
        });

        expect(result).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api.setLoading).toHaveBeenCalledTimes(2);
        expect(api.setLoading.mock.calls[0][0]).toBe(true);
        expect(api.setLoading.mock.calls[1][0]).toBe(false);
        expect(api.captureException).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledWith(error, {
          message: "Fetch failed:",
          extra: expect.objectContaining({
            url: "https://www.test.com/",
            method: "GET",
            parse_json: true,
            request_phase: "fetch",
            request_type: "unknown",
            request_document_visible: true,
            request_likely_teardown: false,
            document_visibility_source: "visibility_state",
            document_visibility_state: "visible",
            document_hidden: false,
            url_integration_type: integrationType,
            url_integration_version: integrationVersion,
            url_host: "www.test.com",
          }),
          tags: expect.objectContaining({
            "uptick.fetch_error": "TypeError",
            "uptick.fetch_host": "www.test.com",
            "uptick.request_phase": "fetch",
            "uptick.request_type": "unknown",
            "uptick.document_visibility_source": "visibility_state",
            "uptick.document_visibility_state": "visible",
            "uptick.request_document_visible": "true",
            "uptick.request_likely_teardown": "false",
          }),
          contexts: expect.objectContaining({
            fetch_request: expect.objectContaining({
              method: "GET",
              parse_json: true,
              phase: "fetch",
              request_type: "unknown",
              document_visible: true,
              likely_teardown: false,
              url_integration_type: integrationType,
              url_integration_version: integrationVersion,
              url_host: "www.test.com",
            }),
            fetch_runtime: expect.objectContaining({
              document_visibility_source: "visibility_state",
              document_visibility_state: "visible",
              document_hidden: false,
            }),
          }),
        });
      } finally {
        restoreVisibility();
      }
    });

    test("does not retry or capture hidden pre-response fetch failures", async() => {
      const restoreVisibility = setDocumentVisibility({
        visibilityState: "hidden",
        hidden: true,
      });
      global.fetch = jest.fn().mockRejectedValue(new TypeError("Load failed"));

      const api = createApi({ captureException: jest.fn((x) => x) });

      try {
        const [result] = await api.fetchResult("https://www.test.com", {
          setLoader: api.setLoading,
        });

        expect(result).toBeNull();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(api.setLoading).toHaveBeenCalledTimes(2);
        expect(api.captureException).toHaveBeenCalledTimes(0);
      } finally {
        restoreVisibility();
      }
    });

    test("merges custom capture context into fetch failures", async() => {
      const error = new TypeError("Telemetry fetch failed");
      global.fetch = jest.fn().mockRejectedValue(error);

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com/events", {
        method: "POST",
        setLoader: api.setLoading,
        captureContext: {
          level: "warning",
          extra: {
            non_blocking: true,
            telemetry_event: "offer_viewed",
          },
          tags: {
            "uptick.non_blocking": "true",
            "uptick.request_importance": "telemetry",
            "uptick.telemetry_event": "offer_viewed",
          },
        },
      });

      expect(result).toBeNull();
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledWith(error, expect.objectContaining({
        level: "warning",
        extra: expect.objectContaining({
          non_blocking: true,
          telemetry_event: "offer_viewed",
          request_type: "offer_event",
        }),
        tags: expect.objectContaining({
          "uptick.non_blocking": "true",
          "uptick.request_importance": "telemetry",
          "uptick.telemetry_event": "offer_viewed",
          "uptick.request_type": "offer_event",
        }),
      }));
    });

    test("captures non-ok HTTP responses without parsing non-suppressible statuses", async() => {
      const json = jest.fn();
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Server Error",
        url: "https://www.test.com/events?first_name=Hidden&zip=12345",
        type: "cors",
        redirected: false,
        json,
      });

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com/events?first_name=Hidden&zip=12345", {
        setLoader: api.setLoading,
      });

      expect(result).toBeNull();
      expect(json).toHaveBeenCalledTimes(0);
      expect(api.captureException).toHaveBeenCalledTimes(1);

      const [error, context] = api.captureException.mock.calls[0];
      expect(error.name).toBe("HttpError");
      expect(error.message).toBe("Fetch failed with HTTP status 500");
      expect(context).toStrictEqual(expect.objectContaining({
        message: "Fetch failed:",
        extra: expect.objectContaining({
          url: "https://www.test.com/events",
          response_status: 500,
          response_status_text: "Server Error",
          response_url: "https://www.test.com/events",
          request_phase: "http_status",
          request_type: "offer_event",
        }),
        tags: expect.objectContaining({
          "uptick.fetch_error": "HttpError",
          "uptick.request_phase": "http_status",
          "uptick.request_type": "offer_event",
        }),
      }));
      expect(JSON.stringify(context)).not.toContain("Hidden");
      expect(JSON.stringify(context)).not.toContain("12345");
    });

    test.each([
      ["placement_disabled", 422, "Integration placement disabled"],
      ["site_blocked", 403, "Publisher site is blocked"],
      ["flow_expired", 410, "Flow TTL has passed"],
    ])("does not capture expected %s responses", async(code, status, title) => {
      const json = jest.fn().mockResolvedValue({
        errors: [
          {
            title,
            code,
          },
        ],
      });
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status,
        statusText: "Expected Empty Result",
        url: "https://www.test.com/offers/new",
        type: "cors",
        redirected: false,
        json,
      });

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result, context] = await api.fetchResult("https://www.test.com/offers/new", {
        setLoader: api.setLoading,
      });

      expect(result).toBeNull();
      expect(context).toStrictEqual({
        code,
        title,
        phase: "http_status",
        responseStatus: status,
      });
      expect(json).toHaveBeenCalledTimes(1);
      expect(api.setLoading).toHaveBeenCalledTimes(2);
      expect(api.captureException).toHaveBeenCalledTimes(0);
    });

    test("does not let the request timeout erase expected response codes during body parsing", async() => {
      jest.useFakeTimers();
      let fetchSignal;
      const json = jest.fn(() => {
        jest.advanceTimersByTime(51);

        if (fetchSignal.aborted) {
          return Promise.reject(new Error("body aborted"));
        }

        return Promise.resolve({
          errors: [
            {
              title: "Integration placement disabled",
              code: "placement_disabled",
            },
          ],
        });
      });
      global.fetch = jest.fn((url, options) => {
        fetchSignal = options.signal;

        return Promise.resolve({
          ok: false,
          status: 422,
          statusText: "Unprocessable Content",
          url: "https://www.test.com/offers/new",
          type: "cors",
          redirected: false,
          json,
        });
      });

      const api = createApi({ captureException: jest.fn((x) => x) });

      try {
        const [result, context] = await api.fetchResult("https://www.test.com/offers/new", {
          setLoader: api.setLoading,
          fetchTimeoutMs: 50,
        });

        expect(result).toBeNull();
        expect(context).toStrictEqual({
          code: "placement_disabled",
          title: "Integration placement disabled",
          phase: "http_status",
          responseStatus: 422,
        });
        expect(json).toHaveBeenCalledTimes(1);
        expect(fetchSignal.aborted).toBe(false);
        expect(api.captureException).toHaveBeenCalledTimes(0);
      } finally {
        jest.useRealTimers();
      }
    });

    test("captures expected-status responses when the body does not contain a readable expected code", async() => {
      const json = jest.fn().mockRejectedValue(new SyntaxError("Unexpected token '<'"));
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: "Unprocessable Content",
        url: "https://www.test.com/offers/new",
        type: "cors",
        redirected: false,
        json,
      });

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com/offers/new", {
        setLoader: api.setLoading,
      });

      expect(result).toBeNull();
      expect(json).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledTimes(1);

      const [error, context] = api.captureException.mock.calls[0];
      expect(error.name).toBe("HttpError");
      expect(context).toStrictEqual(expect.objectContaining({
        extra: expect.objectContaining({
          response_status: 422,
          request_phase: "http_status",
          request_type: "offer",
        }),
        contexts: expect.objectContaining({
          fetch_response: expect.objectContaining({
            response_status: 422,
          }),
        }),
      }));
    });

    test("captures non-suppressed API error titles after checking for empty result codes", async() => {
      const json = jest.fn().mockResolvedValue({
        errors: [
          {
            title: "Integration placement not found",
          },
        ],
      });
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: "Unprocessable Content",
        url: "https://www.test.com/offers/new",
        type: "cors",
        redirected: false,
        json,
      });

      const api = createApi({ captureException: jest.fn((x) => x) });

      const [result] = await api.fetchResult("https://www.test.com/offers/new", {
        setLoader: api.setLoading,
      });

      expect(result).toBeNull();
      expect(json).toHaveBeenCalledTimes(1);
      expect(api.captureException).toHaveBeenCalledTimes(1);

      const [error, context] = api.captureException.mock.calls[0];
      expect(error.name).toBe("HttpError");
      expect(error.message).toBe("Fetch failed with HTTP status 422");
      expect(context).toStrictEqual(expect.objectContaining({
        extra: expect.objectContaining({
          api_error_title: "Integration placement not found",
          response_status: 422,
          response_status_text: "Unprocessable Content",
          request_phase: "http_status",
          request_type: "offer",
        }),
        tags: expect.objectContaining({
          "uptick.fetch_error": "HttpError",
          "uptick.request_phase": "http_status",
          "uptick.request_type": "offer",
        }),
        contexts: expect.objectContaining({
          fetch_api_error: {
            api_error_title: "Integration placement not found",
          },
        }),
      }));
    });

    test("passes an abort signal to fetch so stalled requests can time out", async() => {
      global.fetch = jest.fn(() =>
        Promise.resolve({
          json: () => Promise.resolve({ test: 100 }),
        }),
      );

      const api = createApi({ captureException: jest.fn((x) => x) });

      await api.fetchResult("https://www.test.com", {
        setLoader: api.setLoading,
        fetchTimeoutMs: 50,
      });

      expect(global.fetch).toHaveBeenCalledWith(fetchUrl("https://www.test.com"), fetchOptions("GET"));
      const fetchOptionsArg = global.fetch.mock.calls[0][1];
      expect(fetchOptionsArg.signal.aborted).toBe(false);
    });

    test("marks abort timeout state when the timeout fires", () => {
      jest.useFakeTimers();
      const api = createApi({ captureException: jest.fn((x) => x) });

      try {
        const abortTimeout = api.createAbortTimeout(50);

        expect(abortTimeout.signal.aborted).toBe(false);
        expect(abortTimeout.timedOut()).toBe(false);

        jest.advanceTimersByTime(50);

        expect(abortTimeout.signal.aborted).toBe(true);
        expect(abortTimeout.timedOut()).toBe(true);
        abortTimeout.clear();
      } finally {
        jest.useRealTimers();
      }
    });

    test("still captures fetch errors when failure context building throws", async() => {
      const originalNavigator = global.navigator;
      const fetchError = new Error("parse failed");

      Object.defineProperty(global, "navigator", {
        configurable: true,
        value: {},
      });
      Object.defineProperty(global.navigator, "connection", {
        configurable: true,
        get: () => {
          throw new Error("connection unavailable");
        },
      });

      global.fetch = jest.fn(() =>
        Promise.resolve({
          json: () => Promise.reject(fetchError),
        }),
      );

      const api = createApi({ captureException: jest.fn((x) => x) });

      try {
        const [result] = await api.fetchResult("https://www.test.com", {
          method: "POST",
          setLoader: api.setLoading
        });

        expect(result).toBeNull();
        expect(api.setLoading).toHaveBeenCalledTimes(2);
        expect(api.setLoading.mock.calls[0][0]).toBe(true);
        expect(api.setLoading.mock.calls[1][0]).toBe(false);
        expect(api.captureException).toHaveBeenCalledTimes(1);
        expect(api.captureException).toHaveBeenCalledWith(fetchError, {
          message: "Fetch failed:",
          extra: expect.objectContaining({
            url: "https://www.test.com/",
            method: "POST",
            parse_json: true,
            request_phase: "parse_json",
            fetch_context_error_message: "connection unavailable",
          }),
          tags: expect.objectContaining({
            "uptick.fetch_context_error": "Error",
            "uptick.request_phase": "parse_json",
          }),
          contexts: expect.objectContaining({
            fetch_context_error: expect.objectContaining({
              message: "connection unavailable",
            }),
            fetch_request: expect.objectContaining({
              method: "POST",
              parse_json: true,
              phase: "parse_json",
            }),
          }),
        });
      } finally {
        Object.defineProperty(global, "navigator", {
          configurable: true,
          value: originalNavigator,
        });
      }
    });

  });

  describe("options", () => {
    test("adding app_id and other params to options shows up in expected URLs", async () => {
      const options = {
        app_id: "test_app_123",
        custom_param: "custom_value",
        numeric_param: 42
      };

      const api = createApi(true, { options });
      const returnResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };

      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });

      expect(api.fetchResult).toHaveBeenCalledTimes(1);

      const calledUrl = api.fetchResult.mock.calls[0][0];
      const url = new URL(calledUrl);

      expect(url.searchParams.get("app_id")).toBe("test_app_123");
      expect(url.searchParams.get("custom_param")).toBe("custom_value");
      expect(url.searchParams.get("numeric_param")).toBe("42");
    });

    test("only null, undefined, and blank strings are excluded from query string", async () => {
      const options = {
        app_id: "test_app_123",
        empty_string: "",
        whitespace_string: "   ",
        null_value: null,
        undefined_value: undefined,
        zero_value: 0,
        false_value: false,
        negative_number: -1,
        true_value: true
      };

      const api = createApi(true, { options });
      const returnResult = {
        data: [{
          type: "offer",
          children: [{ something: true }]
        }],
        links: { next_offer: "next_url", offer_event: "event_url" }
      };

      jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(returnResult));
      jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

      await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });

      expect(api.fetchResult).toHaveBeenCalledTimes(1);

      const calledUrl = api.fetchResult.mock.calls[0][0];
      const url = new URL(calledUrl);

      // Should include all valid values including 0, false, negative numbers, true
      expect(url.searchParams.get("app_id")).toBe("test_app_123");
      expect(url.searchParams.get("zero_value")).toBe("0");
      expect(url.searchParams.get("false_value")).toBe("false");
      expect(url.searchParams.get("negative_number")).toBe("-1");
      expect(url.searchParams.get("true_value")).toBe("true");

      // Should not include null, undefined, empty strings, or whitespace-only strings
      expect(url.searchParams.has("empty_string")).toBe(false);
      expect(url.searchParams.has("whitespace_string")).toBe(false);
      expect(url.searchParams.has("null_value")).toBe(false);
      expect(url.searchParams.has("undefined_value")).toBe(false);
    });
  });
});

describe("survey items", () => {
  beforeEach(() => takeSubmission(null));

  const surveyResponse = require("../generation/fixtures/survey_decline.json");

  test("getOfferBase returns a survey item and sends its view through the same path as an offer", async () => {
    const api = createApi(false);
    jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(surveyResponse));
    jest.spyOn(api, "offerViewedEvent").mockImplementation(() => null);

    const result = await api.getOfferBase(offerUrlBase, { method: "GET", setLoader: api.setLoading });

    expect(result.type).toBe("survey");
    expect(result.children).toEqual(surveyResponse.data[0].children);
    expect(result.links).toEqual(surveyResponse.links);
    expect(api.offerViewedEvent).toHaveBeenCalledWith(result);
  });

  test("offerViewedEvent posts the item's declared view event with the usual context", async () => {
    const api = createApi();
    jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple("result"));
    jest.spyOn(api, "getTimeStamp").mockImplementation(() => "timestamp1234");
    const item = { ...surveyResponse.data[0], links: { offer_event: "https://api.uptick.com/old-offer-event" } };

    await api.offerViewedEvent(item);

    const [url, options] = api.fetchResult.mock.calls[0];
    const sent = new URL(url);
    const view = new URL(item.events.view.url);
    expect(`${sent.origin}${sent.pathname}`).toBe(`${view.origin}${view.pathname}`);
    expect(sent.searchParams.get("ev")).toBe("survey_viewed");
    expect(sent.searchParams.get("ts")).toBe("timestamp1234");
    expect(options.captureContext.extra.telemetry_event).toBe("survey_viewed");
  });

  test("offerViewedEvent falls back to the item's links.offer_event for an offer without events", async () => {
    const api = createApi();
    jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple("result"));

    await api.offerViewedEvent({ type: "offer", children: [], links: { offer_event: "https://api.uptick.com/old-offer-event" } });

    const sent = new URL(api.fetchResult.mock.calls[0][0]);
    expect(sent.pathname).toBe("/old-offer-event");
    expect(sent.searchParams.get("ev")).toBe("offer_viewed");
  });

  test("getNextOffer posts a staged event and fetches the next offer without waiting for it", async () => {
    const api = createApi(false);
    api.flow = true;
    let finishPost;
    jest.spyOn(api, "postEvent").mockImplementation(() => new Promise((resolve) => { finishPost = resolve; }));
    jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");
    const event = { url: "https://api.uptick.com/events", ev: "offer_feedback", data: { source: "decline" } };
    stageSubmission(offerUrlBase, { event, values: { reason: "spam" } });

    const result = await api.getNextOffer(offerUrlBase);

    expect(result).toBe("offer");
    expect(api.postEvent).toHaveBeenCalledWith(event, { reason: "spam" });
    expect(api.getOfferBase).toHaveBeenCalledWith(offerUrlBase, { method: "GET", setLoader: api.setLoading });
    expect(takeSubmission(offerUrlBase)).toBeNull();
    finishPost(true);
  });

  test("getNextOffer still returns the next offer when the staged event rejects", async () => {
    const api = createApi(false);
    api.flow = true;
    jest.spyOn(api, "postEvent").mockRejectedValue(new TypeError("postEvent failed"));
    jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");
    stageSubmission(offerUrlBase, { event: { url: "https://api.uptick.com/events", ev: "offer_feedback" }, values: {} });

    expect(await api.getNextOffer(offerUrlBase)).toBe("offer");
    await Promise.resolve();
    expect(api.captureException).toHaveBeenCalledWith(expect.any(TypeError), { extra: { message: "Unhandled error in postEvent" } });
  });

  test("getNextOffer ignores and clears an event staged for a different URL", async () => {
    const api = createApi(false);
    api.flow = true;
    jest.spyOn(api, "postEvent");
    jest.spyOn(api, "getOfferBase").mockImplementation(() => "offer");
    stageSubmission(offerUrlBase, { event: { url: "https://api.uptick.com/events", ev: "offer_feedback" }, values: {} });

    await api.getNextOffer("reject_url");

    expect(api.postEvent).toHaveBeenCalledTimes(0);
    expect(takeSubmission(offerUrlBase)).toBeNull();
  });

  test("postEvent sends the event and field values as a form body, never in the URL", async () => {
    const api = createApi(false);
    jest.spyOn(api, "fetchResult").mockImplementation(() => fetchTuple(null));
    const event = { url: "https://api.uptick.com/v1/places/p/flows/f/events?event_id=e", ev: "offer_feedback", data: { source: "decline" } };

    const posted = await api.postEvent(event, { reason: "spam", comment: "Too many popups" });

    expect(posted).toBe(true);
    const [url, options] = api.fetchResult.mock.calls[0];
    expect(url).toBe(event.url);
    expect(url).not.toContain("popups");
    expect(options.method).toBe("POST");
    expect(options.parseJson).toBe(false);
    expect(Object.fromEntries(options.body)).toEqual({
      ev: "offer_feedback",
      "data[source]": "decline",
      "data[reason]": "spam",
      "data[comment]": "Too many popups",
    });
  });

  test("postEvent passes the body through to fetch", async () => {
    const api = createApi(false);
    const fetchFunction = jest.fn().mockResolvedValue({ ok: true, status: 201, body: null });
    api.fetchFunction = fetchFunction;

    await api.postEvent({ url: "https://api.uptick.com/events", ev: "offer_feedback" }, { reason: "spam" });

    const [, init] = fetchFunction.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(init.body.get("ev")).toBe("offer_feedback");
    expect(init.body.get("data[reason]")).toBe("spam");
  });

  test("postEvent resolves false when the post failed", async () => {
    const api = createApi(false);
    jest.spyOn(api, "fetchResult").mockImplementation(() => [null, { error: new Error("HTTP 422"), responseStatus: 422 }]);

    expect(await api.postEvent({ url: "https://api.uptick.com/events", ev: "offer_feedback" }, { reason: "spam" })).toBe(false);
  });

  test("postEvent warns and skips an event without a url", async () => {
    const api = createApi(false);
    jest.spyOn(api, "fetchResult");

    expect(await api.postEvent({ ev: "offer_feedback" })).toBe(false);
    expect(api.fetchResult).toHaveBeenCalledTimes(0);
    expect(api.captureWarning).toHaveBeenCalledWith("Segment event was missing its url or ev.");
  });
});
