# QA only: retain the digest-pinned Moto server and upstream entrypoint.
FROM motoserver/moto:5.2.5@sha256:59a1965d845249b04def37a0e2565f9cc6c44543cb89b68e90f28f344b3b0d1a
USER root
RUN set -eux; \
    before="$(python -c 'from importlib.metadata import version; print(version("moto"))')"; \
    apk upgrade --no-cache; \
    python -m pip install --no-cache-dir --upgrade 'msgpack>=1.2.3,<2' 'setuptools>=78.1.1' 'urllib3>=2.8.0,<3'; \
    python -m pip check; \
    after="$(python -c 'from importlib.metadata import version; print(version("moto"))')"; \
    echo "Moto package before=$before after=$after"; \
    test "$before" = "$after"; \
    command -v moto_server
ENV HOME=/tmp
USER 65532:65532
