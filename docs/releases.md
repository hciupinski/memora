# Release verification

The release repository is `hciupinski/memora` and the container image is `ghcr.io/hciupinski/memora`. Replace `OWNER/REPO` and `vX.Y.Z` in these examples with the repository and a published stable release. Package access and artifact attestations must be configured before publication.

A stable tag must match the version in `package.json`. CI builds native AMD64 and ARM64 staging images and scans each exact staging digest for high and critical vulnerabilities before assembling and checking the final index. The manifest identifies the index by immutable digest, the exact source commit, the deployment bundle checksum, the PostgreSQL major version, and declared migration and rollback compatibility. The checked-in `release-policy.json` supplies the minimum upgrade version and explicitly tested rollback compatibility; changing schema compatibility requires evidence for each declared version. The runtime additionally requires an exact migration ledger for rollback. The downloadable `sbom.spdx.json` describes the scanned AMD64 image; Buildx also attaches per-platform SBOM and provenance metadata to the images. The workflow issues GitHub provenance attestations for the final index and downloadable files, creates a draft, verifies uploaded asset digests, and only then publishes. An existing release causes the workflow to stop; inspect and resolve any failed draft manually rather than overwriting it.

Playwright browser E2E tests are opt-in for CI and release verification. A default run reports the omission in its job summary; it does not establish that browser tests passed. To run them on a branch manually, use `gh workflow run ci.yml --ref <branch> -f run_playwright=true`. A caller of the reusable workflow can also set the boolean `run_playwright` input to `true`. Other release checks still run normally.

The installer obtains a release manifest and bundle from the pinned GitHub repository and version, then checks the bundle against the manifest. TLS and SHA-256 checks detect transport or accidental corruption, but checksums distributed alongside files do **not** prove publisher identity. Anyone who can replace both files can replace both checksum and content. Inspect and independently verify the installer **before executing it**. For example, after replacing the placeholders and authenticating `gh` if needed:

```sh
gh release download vX.Y.Z --repo OWNER/REPO --pattern "*"
gh attestation verify install.sh --repo OWNER/REPO --signer-workflow OWNER/REPO/.github/workflows/release.yml
gh attestation verify release-manifest.json --repo OWNER/REPO --signer-workflow OWNER/REPO/.github/workflows/release.yml
gh attestation verify memora-deploy.tar.gz --repo OWNER/REPO --signer-workflow OWNER/REPO/.github/workflows/release.yml
sha256sum -c checksums.sha256 # On macOS: shasum -a 256 -c checksums.sha256
```

Check the verified provenance's source commit and workflow against the intended release. For the container image, use the immutable reference from the independently verified manifest and verify its provenance using `gh attestation verify oci://ghcr.io/owner/repo@sha256:DIGEST --repo OWNER/REPO --signer-workflow OWNER/REPO/.github/workflows/release.yml`. The digest is a placeholder in this example. GitHub's artifact-attestation availability depends on repository visibility and account eligibility. A successful local fixture test does not mean an attestation or release has actually been published.

For a private release, authorize `gh` to download assets and provide the downloaded files to the installer; authenticate Docker separately to pull a private GHCR image. Do not put tokens on the command line or in this repository. See [operations](operations.md) for the installer options and recovery procedures.
