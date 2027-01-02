# Disposable synthetic QA only. Keep the official MongoDB server; remove unused tooling.
FROM mongo:8.0@sha256:a41c17abd625b1417858c7c316906cf295f219a8d2fa19340b96be04b3233908
USER root
RUN set -eux; \
    apt-mark manual mongodb-org-server; \
    apt-mark hold mongodb-org-server; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get purge -y mongodb-org mongodb-org-tools mongodb-org-database-tools-extra mongodb-database-tools mongodb-mongosh mongodb-org-shell mongodb-org-mongos mongodb-org-database; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y; \
    rm -f /usr/local/bin/gosu /usr/local/bin/docker-entrypoint.sh; \
    rm -rf /opt/js-yaml; \
    test ! -e /opt/js-yaml; \
    rm -rf /var/lib/apt/lists/*; \
    command -v mongod; \
    ! command -v mongosh; \
    ! command -v gosu; \
    ! command -v mongodump
USER 999:999
ENTRYPOINT ["mongod"]
CMD ["--bind_ip_all"]
