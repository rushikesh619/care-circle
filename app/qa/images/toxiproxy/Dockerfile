# QA only: rebuild both upstream 2.13.0 executables with patched Go.
FROM golang:1.27.5-alpine3.25 AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOBIN=/out
RUN set -eux; \
    go version; \
    go install -trimpath -ldflags="-s -w" github.com/Shopify/toxiproxy/v2/cmd/server@v2.13.0; \
    go install -trimpath -ldflags="-s -w" github.com/Shopify/toxiproxy/v2/cmd/cli@v2.13.0; \
    go version -m /out/server; \
    go version -m /out/cli
FROM scratch
COPY --from=build /out/server /toxiproxy
COPY --from=build /out/cli /toxiproxy-cli
ENV LOG_LEVEL=info
USER 65532:65532
EXPOSE 8474
ENTRYPOINT ["/toxiproxy"]
CMD ["-host=0.0.0.0"]
