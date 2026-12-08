# Minimal, rootless container image (static binary on scratch).
#   docker build -t dashing-boulders .
#   docker run --rm -p 8080:8080 --read-only --cap-drop ALL \
#     --security-opt no-new-privileges -v boulders-data:/data dashing-boulders
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=docker
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" \
      -o /out/dashing-boulders ./cmd/dashing-boulders \
 && mkdir -p /out/data && /out/dashing-boulders -check

FROM scratch
COPY --from=build /out/dashing-boulders /dashing-boulders
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/dashing-boulders", "-data-dir", "/data", "-port", "8080"]
