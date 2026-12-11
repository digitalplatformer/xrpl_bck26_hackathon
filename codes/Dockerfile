# setup・api・seed・frontend で共通に使うイメージ（codes/ をまるごと入れる）
FROM node:24-slim

RUN npm install -g pnpm@11.1.3

WORKDIR /app

# 依存だけ先に入れて、ソースを変えたときもキャッシュが効くようにする
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY api/package.json api/
COPY frontend/package.json frontend/
COPY setup/package.json setup/
COPY check-xrpl/package.json check-xrpl/
COPY packages/config/package.json packages/config/
COPY packages/xrpl-kit/package.json packages/xrpl-kit/
RUN pnpm install --frozen-lockfile

COPY . .
