# QA only: retain the pinned scanner and use its unprivileged entrypoint.
FROM clamav/clamav:stable@sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56
USER root
RUN set -eux; \
    apk upgrade --no-cache; \
    clamd --version; \
    test -x /init-unprivileged; \
    install -d -m 775 -o clamav -g clamav /run/clamav /var/log/clamav; \
    chown -R clamav:clamav /var/lib/clamav
USER clamav
ENTRYPOINT ["/init-unprivileged"]
