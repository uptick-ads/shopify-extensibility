# Uptick Shopify Extensibility

Loads and renders Uptick offers inside a Shopify checkout UI extension built with Preact. The host extension supplies the Shopify API object and its own state. This package fetches the offers and renders them.

## Install

Install a release from GitHub, replacing `<tag>` with one from the [tags list](https://github.com/uptick-ads/shopify-extensibility/tags). Keep the quotes:

```shell
npm install "github:uptick-ads/shopify-extensibility#<tag>"
```

Use a release newer than `2026.12.15+1`. Earlier ones install, but their JSX files don't name Preact as their JSX runtime, so they can't be built from `node_modules`.

In an npm workspace, add `-w <extension folder>` so the dependency is recorded in the extension's own `package.json`.

`preact` `^10.10.0` is a peer dependency. The host extension must depend on it, so the bundle contains a single copy shared by the host and this package. Node 24.11 or newer is required.

## Configure the extension

Declare these capabilities in the host's `shopify.extension.toml`, under the `[[extensions]]` entry that renders the offers:

```toml
[extensions.capabilities]
network_access = true

[extensions.capabilities.collect_buyer_consent]
customer_privacy = true
```

- **`network_access`** is required. The package loads every offer from the Uptick API with `fetch`. Without it, Shopify blocks those requests, `getInitialOffer` returns `false`, and the shopper sees no offer. The only sign is an error passed to `captureException`, which logs to the console by default.
- **`collect_buyer_consent.customer_privacy`** is needed for offers that open in a sheet, because Shopify only renders a sheet for extensions that declare it. Without it, the package doesn't tell Uptick that the extension can show sheets, so Uptick doesn't send them. Other offers still work.

Shopify also has to approve network access for your app before you can publish the extension. Request it in the Dev Dashboard, in the app's settings under **Access requests**. See [Shopify's network access documentation](https://shopify.dev/docs/apps/build/checkout/capabilities#network-access).

## Use

Import modules by path, including the file extension. The package ships its source and has no main entry point.

```jsx
import { useEffect, useState } from "preact/hooks";
import UptickApi from "@uptick-ads/shopify-extensibility/services/api.js";
import UptickFlow from "@uptick-ads/shopify-extensibility/components/UptickFlow.jsx";

export default function Offers() {
  const [api] = useState(() => new UptickApi());
  const [loading, setLoading] = useState(true);
  const [offer, setOffer] = useState(null);

  useEffect(() => {
    api.setup({ shopApi: shopify, setLoading });
    api.getInitialOffer("order_confirmation").then(setOffer);
  }, [api]);

  async function nextOffer(url) {
    setOffer(await api.getNextOffer(url));
  }

  return <UptickFlow offer={offer} loading={loading} nextOffer={nextOffer} />;
}
```

An `UptickApi` instance loads one flow, and a second `getInitialOffer` call on it returns no offer. Creating it in `useState`, as above, gives each mount its own instance, so the component can unmount and mount again. Each mount then starts a new flow. If your extension's entry file renders the component only once, you can create the instance at module level instead and pass it in as a prop.

Pass `"order_status"` instead of `"order_confirmation"` on the order status page.

If you embed this repository as a git submodule, that still works. To switch to the package, replace the submodule's relative path in your imports with `@uptick-ads/shopify-extensibility`. The rest of each path stays the same.

## Jest

Jest doesn't transform files in `node_modules` by default, and this package ships untranspiled ES modules and JSX. Exclude it, along with Preact, from `transformIgnorePatterns`:

```js
transformIgnorePatterns: [
  "/node_modules/(?!preact|@preact|@testing-library|@uptick-ads/shopify-extensibility)"
]
```

Babel must also convert the package's ES modules to CommonJS and compile its JSX with Preact. Put this in a project-wide `babel.config.cjs`, because Babel doesn't apply a `.babelrc` to files in `node_modules`:

```js
module.exports = {
  presets: [
    "@babel/preset-env",
    ["@babel/preset-react", { runtime: "automatic", importSource: "preact" }]
  ]
};
```

## Local development against a host

`npm link` and other symlinked installs don't work. The bundler resolves `preact` from the linked checkout's real location, so it either bundles a second Preact or can't find one. To try local changes in a host, install a tarball:

```shell
npm pack
npm install /path/to/uptick-ads-shopify-extensibility-1.0.0.tgz
```

## Contributing

Run `npm ci`, then `npm run lint` and `npm run test:coverage`.

- Every JSX source file must start with exactly `/** @jsxImportSource preact */` on one line, with no other `@jsxImportSource` or `@jsxRuntime` comment after it. Lint enforces both.
- The Git hooks are installed by `postprepare`, not `prepare`. npm installs all of a git dependency's development dependencies when it has a `prepare` script, so adding one would slow down every host's install.
