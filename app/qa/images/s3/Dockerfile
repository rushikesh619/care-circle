# QA only: retain Moto 5.2.5 and its upstream server entrypoint.
FROM motoserver/moto:5.2.5@sha256:59a1965d845249b04def37a0e2565f9cc6c44543cb89b68e90f28f344b3b0d1a
USER root
RUN set -eux; \
    apk upgrade --no-cache; \
    python -m pip install --no-cache-dir --upgrade 'msgpack>=1.2.3,<2' 'setuptools>=78.1.1' 'urllib3>=2.8.0,<3'; \
    python -m pip check; \
    python -c "from importlib.metadata import version; assert version('moto') == '5.2.5'"; \
    command -v moto_server
