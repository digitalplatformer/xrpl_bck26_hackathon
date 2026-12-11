# Shared image for api and frontend (copies the whole codes/ directory)
FROM node:24-slim

RUN npm install -g pnpm@11.1.3

WORKDIR /app

# Install dependencies first so the layer stays cached when only sources change
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY api/package.json api/
COPY frontend/package.json frontend/
COPY setup/package.json setup/
COPY check-xrpl/package.json check-xrpl/
COPY packages/config/package.json packages/config/
COPY packages/xrpl-kit/package.json packages/xrpl-kit/
RUN pnpm install --frozen-lockfile

COPY . .
