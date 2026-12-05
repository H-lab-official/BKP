FROM node:24-bookworm-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY frontend frontend
COPY tsconfig.json vite.config.mts ./
RUN npm run build

FROM rust:1-bookworm AS backend
WORKDIR /app
COPY backend backend
COPY frontend/src/data frontend/src/data
RUN cargo build --locked --release --manifest-path backend/Cargo.toml

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* && useradd --uid 10001 --create-home seatcollab
WORKDIR /app
COPY --from=backend /app/backend/target/release/seat-collab-api /app/seat-collab-api
COPY --from=frontend /app/dist /app/dist
USER seatcollab
EXPOSE 5173
CMD ["/app/seat-collab-api"]
