# Publishing

Releases are made from DevOrbit ("Yeni sürüm yayınla") or from the Actions tab:

1. **Prepare release** (`release-prepare.yml`, `workflow_dispatch`, input `bump`: patch/minor/major) runs the tests, bumps `package.json`, moves the `Unreleased` CHANGELOG notes under the new version, pushes the commit and the `vX.Y.Z` tag, then starts **Release**.
2. **Release** (`publish.yml`) tests, packages the VSIX, creates the GitHub Release and publishes to the Marketplace with Trusted Publishing (OIDC, no token).

## One-time setup

- Marketplace publisher **EmreY** → add a Trusted Publishing policy for this repository (`EmreYildiz-hub/flutter-test-architect`, workflow `publish.yml`). The policy of Flutter Architect does not cover this extension.
- Repository variable `MARKETPLACE_TRUSTED_PUBLISHING=true` (until then the Marketplace job is skipped and only the GitHub Release is created).
- DevOrbit's token needs *Contents: write* and *Actions: write* on this repository to start **Prepare release**.
