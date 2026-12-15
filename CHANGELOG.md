# Changelog

## [2026.12.15+1] - 2026-12-15

### 🚀 Added
- [sc-6438] Withhold shopper identifiers without consent and send the extension's capabilities

## [2026.12.7+2] - 2026-12-07

### Chore
- *(deps)* Bump the release-actions group across 1 directory with 2 updates
- *(deps-dev)* Bump the lint-toolchain group across 1 directory with 3 updates

## [2026.12.7+1] - 2026-12-07

### 🔧 Miscellaneous
- Update ESLint, eslint-react, Babel and the Slack release action, and patch cross-spawn, minimatch and ws advisories

## [2026.12.3+1] - 2026-12-03

### 🚀 Added
- [sc-6320] Send customer privacy flags when the flow is created

### 🐛 Fixed
- [sc-6320] Send flow request body fields only after the shop lookup

## [2026.11.30+1] - 2026-11-30

### 🚀 Added
- [sc-6320] Send extra flow request fields in a form body

## [2026.11.24+1] - 2026-11-24

### 🔧 Miscellaneous
- [sc-6354] Move to Shopify UI extensions 2026-10

## [2026.11.19+4] - 2026-11-19

### Chore
- *(deps)* Bump softprops/action-gh-release
- *(deps-dev)* Bump @babel/core from 8.0.9 to 8.1.2 in the babel group
- *(deps-dev)* Bump the lint-toolchain group with 6 updates

## [2026.11.19+3] - 2026-11-19

### ✨ Changed
- Merge remote-tracking branch 'origin/main' into HEAD
- Merge remote-tracking branch 'origin/main' into HEAD

### Chore
- *(deps-dev)* Bump zod from 4.4.3 to 4.6.7

## [2026.11.19+2] - 2026-11-19

### 🔧 Miscellaneous
- Hold Preact majors in Dependabot until Shopify moves

## [2026.11.19+1] - 2026-11-19

### Chore
- *(deps-dev)* Bump the babel group with 2 updates
- *(deps-dev)* Bump @testing-library/preact from 3.2.4 to 3.2.6
- *(deps-dev)* Bump the lint-toolchain group with 4 updates

## [2026.11.12+1] - 2026-11-12

### 🚀 Added
- Render the feedback survey from the next-offer response

## [2026.11.11+2] - 2026-11-11

### 🐛 Fixed
- Keep a discount read failure from dropping later shop params

## [2026.11.11+1] - 2026-11-11

### 🚀 Added
- Send order prices when creating a flow

## [2026.10.1+1] - 2026-10-01

### 🔧 Miscellaneous
- Update dependabot dependencies

## [2026.9.9+2] - 2026-09-09

### Chore
- *(deps-dev)* Bump @preact/signals

## [2026.9.9+1] - 2026-09-09

### 🔧 Miscellaneous
- Update dependabot dependencies

## [2026.8.20+1] - 2026-08-20

### 🔧 Miscellaneous
- Updating dependencies and workflows to latest versions

## [2026.8.4+1] - 2026-08-04

### 🔧 Miscellaneous
- Updating github workflow

## [2026.8.3+1] - 2026-08-03


### Chore
- *(deps)* Bump slackapi/slack-github-action from 3.0.3 to 4.0.0
- *(deps)* Bump actions/setup-node from 6 to 7
- *(deps)* Bump 1password/load-secrets-action from 4 to 4.1.1

## [2026.7.8+1] - 2026-07-08


### Chore
- *(deps)* Bump actions/checkout from 6 to 7

## [2026.6.15+1] - 2026-06-15


### 🚀 Added
- Updated api to only report unexpected errors

## [2026.6.10+2] - 2026-06-10


### 🐛 Fixed
- Remove options preflight and retry failed attempts

## [2026.6.10+1] - 2026-06-10


### 🚀 Added
- Enhance error request exception information

## [2026.6.1+2] - 2026-06-01


### Chore
- *(deps)* Bump orhun/git-cliff-action from 4.7.1 to 4.8.0

## [2026.6.1+1] - 2026-06-01


### Chore
- *(deps)* Bump slackapi/slack-github-action from 3.0.1 to 3.0.3
- *(deps)* Bump softprops/action-gh-release from 2 to 3

## [2026.5.21+1] - 2026-05-21


### ✨ Changed
- Migrated from React to Preact, updated babel, eslint, and jest configs accordingly
- Replaced individual component files (Badge, Button, Grid, Link, etc.) with a single dynamic `Generator` that renders any Shopify UI Web component
- Simplified `UptickFlow` down to a thin wrapper around Generator
- Removed legacy v1 components (`OfferBadges`, `OfferButtons`, `OfferImageWrapper`, etc.)
- Removed utility helpers that are no longer needed (`formatAttributes`, `offers`)

### 🐛 Fixed
- Prevent infinite redirect loops and catch silent failures in offer fetching

### 🔧 Miscellaneous
- Dependency cleanup — added missing `@babel/core` and `babel-jest`, removed unused `deepmerge`
- Improved test coverage and enabled Jest coverage thresholds

## [2026.4.23+1] - 2026-04-23

### 🚀 Added
- Editor check for theme editor

## [2026.4.13+1] - 2026-04-13

### Chore
- *(deps)* Bump EndBug/add-and-commit from 9 to 10
- *(deps)* Bump 1password/load-secrets-action from 3 to 4
- *(deps)* Bump slackapi/slack-github-action from 2.1.1 to 3.0.1

## [2026.3.25+1] - 2026-03-25

### 🔧 Miscellaneous
- Pull in customer id from Shop Api

## [2026.3.23+3] - 2026-03-23

## [2026.3.23+2] - 2026-03-23

## [2026.3.23+1] - 2026-03-23

### 🐛 Fixed
- Update release configuration to use token

## [2026.3.19+1] - 2026-03-19

### 🚀 Added
- A no redirect option to existing calls

## [2026.3.12+4] - 2026-03-12

### Chore
- *(deps)* Bump actions/checkout from 5 to 6
- *(deps)* Bump orhun/git-cliff-action from 4.6.0 to 4.7.1
- *(deps)* Bump actions/setup-node from 5 to 6

## [2026.3.12+3] - 2026-03-12

### 🔧 Miscellaneous
- Skip changelog on dependabot

## [2026.3.12+2] - 2026-03-12

### 🚀 Added
- Dependabot workflow checks

## [2026.3.12+1] - 2026-03-12

### 🔧 Miscellaneous
- Bring CI config up to date

## [2026.3.5+1] - 2026-03-05

### 🔧 Miscellaneous
- Summarizing Change Log

## [2026.3.4+3] - 2026-03-04

### 🐛 Fixed
- Changelog generation now runs only for internal branches.

## [2026.3.4+2] - 2026-03-04

### ✨ Changed
- Internal release metadata update.

## [2026.3.4+1] - 2026-03-04

### 🚀 Added
- New `UptickFlow` component with loading and next-offer progression support.
- Unified offer-rendering component architecture.
- API client constructor options and release/changelog notification support.

### 🐛 Fixed
- Flow requests now pass referer and include required API context.
- Offer retrieval flow uses GET for next-offer requests.

### ✨ Changed
- Flow now supports dynamic `integrationId` and additional shop parameters.
- API payloads now include versioning and `confirmation_number` tracking.
- Offer links support accept and reject actions.
- Extraction package simplified and migrated away from git submodule component imports.
- Upgraded to Shopify UI Extensions `2025-07` and refreshed lint/test tooling.

### 🧪 Testing
- Expanded API test coverage for the new flow behavior.

## [0.0.0] - 2025-01-15

### ✨ Changed
- Initial commit.

