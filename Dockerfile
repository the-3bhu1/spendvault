FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498

WORKDIR /app

COPY package*.json ./

RUN npm ci --no-audit --no-fund

COPY . .

EXPOSE 5173

CMD ["npm","run","dev","--","--host","0.0.0.0"]