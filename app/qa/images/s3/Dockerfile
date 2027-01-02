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
    command -v moto_server; \
    python -c 'import pip; from pathlib import Path; p = Path(pip.__file__).parent / "_vendor" / "vendor.txt"; print(p.read_text())'; \
    python -m pip uninstall --yes pip; \
    python -c 'from importlib.util import find_spec; assert find_spec("pip") is None, "pip runtime files remain"'; \
    python -c 'from importlib.metadata import version; print({name: version(name) for name in ("moto", "msgpack", "setuptools", "urllib3")})'; \
    python -c 'import moto.server, msgpack, urllib3'
ENV HOME=/tmp
USER 65532:65532
