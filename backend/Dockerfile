FROM golang:1.25-alpine AS build
WORKDIR /src
ENV CGO_ENABLED=0 GOPROXY=off
COPY go.mod main*.go ./
COPY cloud ./cloud
COPY handler ./handler
COPY model ./model
COPY storage ./storage
RUN go test ./... && go build -trimpath -ldflags="-s -w" -o /out/echosocial .
# Seed media is optional. Keep the compiler layer cached when only images change.
COPY . /assets
RUN mkdir -p /assets/seed

FROM alpine:3.22
WORKDIR /app
RUN addgroup -S -g 10001 echoapp && adduser -S -D -H -u 10001 -G echoapp echoapp \
    && mkdir -p /app/data && chown echoapp:echoapp /app/data && chmod 700 /app/data
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/echosocial /app/echosocial
COPY --from=build /assets/seed /app/seed
ENV LISTEN_ADDR=:8080 DATA_DIR=/app/data SEED_DIR=/app/seed
EXPOSE 8080
USER 10001:10001
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["/app/echosocial"]
