FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN node tools/build.mjs
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server/index.mjs"]
