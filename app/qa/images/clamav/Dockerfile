# QA only: retain the pinned scanner, signatures and upstream startup behavior.
FROM clamav/clamav:stable@sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56
USER root
RUN set -eux; \
    apk upgrade --no-cache; \
    clamd --version
