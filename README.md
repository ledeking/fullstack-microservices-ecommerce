# Fullstack Microservices Ecommerce

Distributed commerce application with service separation, asynchronous events, and API integration.

Fullstack Microservices Ecommerce is a fullstack storefront built as independently deployable services. A React client talks only to an API gateway. Domain services own their data, publish events to RabbitMQ, and complete checkout through a reservation-payment saga.

For technical support, questions, or collaboration opportunities, feel free to contact me at [gmail: rainydaylover1222@gmail.com, telegram: https://t.me/ledeking].

## Features

- Customer registration, login, and JWT sessions
- Product catalog with search, categories, and Redis caching
- Per-user shopping cart with live catalog pricing
- Checkout saga: order → inventory reservation → mock payment → confirmation
- Compensation when stock is insufficient or a card is declined
- In-app notifications driven by domain events
- Admin catalog management and stock adjustments
- Health checks, correlation IDs, and Docker Compose orchestration

## Architecture

```
React storefront
      │
      ▼
 API Gateway :8080
      │
      ├── Auth service          :3001   PostgreSQL auth_db
      ├── Catalog service       :3002   PostgreSQL catalog_db + Redis
      ├── Inventory service     :3003   PostgreSQL inventory_db
      ├── Cart service          :3004   PostgreSQL cart_db
      ├── Order service         :3005   PostgreSQL order_db
      ├── Payment service       :3006   PostgreSQL payment_db
      └── Notification service  :3007   PostgreSQL notification_db
                │
                └── RabbitMQ topic exchange  commerce.events
```

See [docs/architecture.md](docs/architecture.md) for the checkout saga and [docs/api.md](docs/api.md) for the HTTP surface.

## Tech stack

- **Frontend:** React, TypeScript, Vite, React Router
- **Services:** Node.js, Express, TypeScript
- **Data:** PostgreSQL (database-per-service), Redis
- **Messaging:** RabbitMQ
- **Runtime:** Docker Compose

## Repository layout

```
frontend/                 Storefront and admin UI
services/api-gateway/     Public HTTP entry point
services/auth-service/    Identity and roles
services/catalog-service/ Products and categories
services/inventory-service/ Stock and reservations
services/cart-service/    Shopping carts
services/order-service/   Orders and checkout saga
services/payment-service/ Mock payment capture
services/notification-service/ Inbox notifications
packages/shared/          Events, auth, DB, HTTP helpers
infra/postgres/init.sql   Creates one database per service
```

## Prerequisites

- Node.js 20+
- Docker and Docker Compose

This repository ships source and configuration only. Install dependencies locally when you are ready to run the stack.

## Quick start with Docker

```bash
cp .env.example .env
docker compose up --build
```

Then open:

- Storefront: http://localhost:5173
- API gateway: http://localhost:8080/api/health
- RabbitMQ management: http://localhost:15672 (`commerce` / `commerce`)

Seeded admin account:

- Email: `admin@commerce.local`
- Password: `Admin123!`

Checkout uses a mock card processor. Any card number succeeds except one ending in `0000`, which simulates a decline and rolls the order back.

## Local development

1. Start infrastructure only:

```bash
docker compose up postgres redis rabbitmq
```

2. Copy environment files and install packages:

```bash
cp .env.example .env
npm install
npm run build --workspace=@commerce/shared
```

3. Start each service in its own terminal from the repo root, after exporting `.env` or copying it into the process environment:

```bash
npm run dev --workspace=@commerce/auth-service
npm run dev --workspace=@commerce/catalog-service
npm run dev --workspace=@commerce/inventory-service
npm run dev --workspace=@commerce/cart-service
npm run dev --workspace=@commerce/order-service
npm run dev --workspace=@commerce/payment-service
npm run dev --workspace=@commerce/notification-service
npm run dev --workspace=@commerce/api-gateway
npm run dev --workspace=@commerce/frontend
```

The Vite dev server proxies `/api` to the gateway.

## Event catalog

| Routing key | Publisher | Typical consumers |
| --- | --- | --- |
| `user.registered` | Auth | Notification |
| `product.created` | Catalog | Inventory |
| `order.created` | Order | Inventory, Payment, Notification |
| `inventory.reserved` | Inventory | Order, Payment |
| `inventory.reservation_failed` | Inventory | Order |
| `payment.succeeded` | Payment | Order, Inventory |
| `payment.failed` | Payment | Order |
| `order.confirmed` | Order | Notification |
| `order.cancelled` / `order.failed` | Order | Inventory, Notification |

## Design notes

- **Service separation.** Each bounded context has its own process, port, and database.
- **API integration.** The gateway is the only public backend. Internal cart reads use `x-internal-token`.
- **Asynchronous events.** Checkout continues after the order is accepted; the UI polls order status until the saga settles.
- **Idempotent consumers.** Services record processed event IDs before applying side effects.

## Contact Information

- Gmail: rainydaylover1222@gmail.com
- Telegram: https://t.me/ledeking
