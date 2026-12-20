FROM docker.io/library/golang:1.27.5 AS build

WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY server/ ./server/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/jobs-server ./server/cmd/example

FROM docker.io/library/alpine:3.22

RUN addgroup -S jobs \
    && adduser -S -G jobs jobs \
    && mkdir -p /data \
    && chown jobs:jobs /data

WORKDIR /app
COPY --from=build --chown=jobs:jobs /out/jobs-server /app/jobs-server
COPY --from=build --chown=jobs:jobs /src/server/config /app/server/config

ENV APP_ENVIRONMENT=prd \
    SQLITE_DSN=/data/jobs.db \
    BADGER_DIR=/data/jobs

EXPOSE 8080
VOLUME ["/data"]
USER jobs
ENTRYPOINT ["/app/jobs-server"]
