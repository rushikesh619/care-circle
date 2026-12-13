# Disposable synthetic QA only. Update Alpine packages before scanning the final image.
FROM redis:8.8.6-alpine
USER root
RUN apk upgrade --no-cache
USER redis
ENTRYPOINT ["redis-server"]
