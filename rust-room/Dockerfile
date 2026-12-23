FROM rust:1.91.1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
COPY web/ web/
RUN cargo build --release --locked

FROM debian:bookworm-slim
COPY --from=build /app/target/release/afterhours-online /usr/local/bin/afterhours-online
COPY HLS-LICENSE.txt LUCIDE-LICENSE.txt /usr/share/doc/afterhours/
USER 65534:65534
ENV PORT=8787 BIND_ALL=1
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/afterhours-online"]
