# Campus Meals

### A campus-first food ordering, meal subscription, and delivery management platform.

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle%20ORM-C5F74F?logo=drizzle&logoColor=black)](https://orm.drizzle.team/)

**Campus Meals** is a campus-oriented food ordering and meal subscription platform designed to simplify how students discover meals, manage subscriptions, and receive food through coordinated campus delivery operations.

The platform connects students, restaurants, riders, and administrators through dedicated interfaces and a centralized operational backend.

---

## Table of Contents

- [Overview](#overview)
- [Core Features](#core-features)
- [Platform Architecture](#platform-architecture)
- [Technology Stack](#technology-stack)
- [Application Workflows](#application-workflows)
- [Getting Started](#getting-started)
- [Environment Configuration](#environment-configuration)
- [Database Setup](#database-setup)
- [Available Commands](#available-commands)
- [Testing](#testing)
- [Security Considerations](#security-considerations)
- [Integrations](#integrations)
- [Project Structure](#project-structure)
- [Deployment](#deployment)
- [Limitations and Scope](#limitations-and-scope)
- [Contributing](#contributing)
- [License](#license)
- [Acknowledgements](#acknowledgements)

---

## Overview

Campus Meals is designed around a simple idea:

**Make everyday campus food ordering more organized, predictable, and convenient.**

Traditional food ordering focuses primarily on individual transactions. Campus Meals introduces a subscription-oriented model that supports recurring meal requirements, coordinated restaurant preparation, rider assignment, and verified meal handovers.

The platform provides five operational interfaces:

| Interface | Purpose |
|---|---|
| Student Portal | Meal discovery, subscriptions, wallet, pickup preferences, and order history |
| Restaurant Portal | Menu management, meal preparation, and order coordination |
| Rider Portal | Delivery assignments, dispatch, and QR-based handover |
| Operations Admin | Platform monitoring, subscription oversight, and operational management |
| Super Admin | Restricted administrative access and platform-level controls |

A public-facing website and contact interface provide the entry point for students and potential partners.

## Core Features

### 1. Student Experience

- Browse available campus meals and restaurant offerings.
- Explore meal subscription plans.
- Manage subscription credits and wallet balance.
- Select meals and available time slots.
- Configure campus pickup preferences.
- View upcoming meals and order history.
- Skip eligible meals according to configured cutoff rules.
- Access QR-based meal verification passes.

### 2. Restaurant Management

- Restaurant-facing operational dashboard.
- Campus menu management.
- Curated dish and item management.
- Meal preparation and order coordination.
- Restaurant-specific operational visibility.

### 3. Rider and Delivery Operations

- Rider-specific dashboard.
- Delivery and batch assignment workflows.
- QR-based student and meal verification.
- Scanner support with fallback verification methods.
- Delivery audit records and handover validation.

### 4. Operations Administration

- Centralized operational dashboard.
- Student and subscription visibility.
- Restaurant and menu oversight.
- Demand aggregation and batch coordination.
- Financial reporting and operational monitoring.

### 5. Super Admin

- Dedicated administrative authentication.
- Restricted administrative access.
- Credential synchronisation controls.
- Financial reporting and pricing management.
- Platform-level configuration and oversight.

### 6. Financial and Subscription Engine

The platform includes a centralized pricing engine designed to manage:

- Subscription plan catalogues.
- Meal credits and add-ons.
- Pricing versions.
- Restaurant and delivery economics.
- Financial reporting and contribution analysis.

The financial model provides configurable assumptions and reporting. Its calculated figures should not be interpreted as audited business performance.

### 7. QR-Based Meal Handover

Campus Meals includes a server-managed QR verification workflow.

Its purpose is to associate a meal handover with the relevant student, order, and delivery context.

The implementation includes:

- QR pass generation.
- Rider-side scanning.
- Server-side verification.
- One-time redemption protections.
- Expiry and validation checks.
- Handover audit records.

---

## Platform Architecture

Campus Meals uses a TypeScript-based application architecture with a Node.js server and browser-based portal interfaces.

### High-level architecture

```text
                    CAMPUS MEALS
                          |
             +------------+------------+
             |                         |
        Public Website             Authentication
             |                         |
             +------------+------------+
                          |
                   Application Server
                          |
        +-----------------+-----------------+
        |                 |                 |
   Student Portal    Restaurant Portal   Rider Portal
        |                 |                 |
        +-----------------+-----------------+
                          |
                 Operations Backend
                          |
        +-----------------+-----------------+
        |                 |                 |
   Admin Services    QR Verification    Pricing Engine
        |                 |                 |
        +-----------------+-----------------+
                          |
                   Data Layer
                          |
              +-----------+-----------+
              |                       |
          PostgreSQL              JSON Mode
          (Neon)              (Local Development)
```

### Persistence

The application supports two persistence approaches:

- **PostgreSQL:** Persistent relational storage using Neon PostgreSQL and Drizzle ORM.
- **JSON mode:** Local development and testing persistence.

The application includes database migrations and repository-level data access abstractions.

---

## Technology Stack

| Category | Technologies |
|---|---|
| Language | TypeScript, JavaScript |
| Runtime | Node.js |
| Frontend | HTML5, CSS3, TypeScript |
| Build System | TypeScript Compiler, esbuild |
| Database | PostgreSQL, Neon |
| ORM | Drizzle ORM |
| Database Migrations | drizzle-kit |
| External Integration | Swiggy MCP |
| Visual Effects | GSAP, Motion, WebGPU-based visuals |
| Version Control | Git, GitHub |
| Deployment Targets | Vercel and Node.js hosting environments |

---

## Application Workflows

### Student ordering workflow

1. Student signs in.
2. Student discovers available meals.
3. Student selects a meal and an available slot.
4. Subscription credits or configured wallet balance are applied.
5. The order becomes available to the operational workflow.
6. The restaurant prepares the meal.
7. A rider receives the relevant delivery or handover assignment.
8. The student presents the QR pass.
9. The rider verifies the handover.
10. The transaction and audit records are updated.

### Restaurant workflow

1. Restaurant accesses its portal.
2. Restaurant manages available menu items.
3. Incoming meal requirements are coordinated.
4. Preparation and dispatch operations are updated.
5. The platform records the relevant operational status.

### Rider workflow

1. Rider accesses assigned delivery work.
2. Rider reviews relevant batches and assignments.
3. Rider reaches the designated handover point.
4. Student QR information is scanned and validated.
5. The handover is recorded.

---

## Getting Started

### Prerequisites

Install the following before starting development:

- Node.js (a supported LTS release).
- npm.
- Git.
- PostgreSQL or a Neon PostgreSQL database for PostgreSQL mode.

### 1. Clone the repository

```bash
git clone https://github.com/yashmishra1201-arch/campus-meals.git
cd campus-meals
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a local `.env` file in the project root.

Use the variable names and requirements defined by the current application configuration. See [Environment Configuration](#environment-configuration).

Never commit `.env` files or production credentials.

### 4. Build the application

```bash
npm run build
```

### 5. Start the application

```bash
npm start
```

The start script builds the application and launches the local Node.js server.

Open the local address and port configured by the application.

---

## Environment Configuration

The following configuration variables are relevant to the application architecture. Their exact required/optional status should be verified against the current server configuration.

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Runtime environment |
| `DATABASE_URL` | PostgreSQL connection URL |
| `PERSISTENCE_MODE` | Selects the persistence implementation |
| `SUPER_ADMIN_USERNAME` | Super Admin account configuration |
| `SUPER_ADMIN_PASSWORD` | Super Admin credential configuration |
| Swiggy MCP configuration | External MCP integration settings |

Example configuration:

```env
NODE_ENV=development
PERSISTENCE_MODE=json

# PostgreSQL configuration when using postgres mode
DATABASE_URL=

# Super Admin credentials
SUPER_ADMIN_USERNAME=
SUPER_ADMIN_PASSWORD=
```

Do not use example credentials in a deployed environment.

For production, configure secrets through your hosting provider's environment-variable settings.

---

## Database Setup

Campus Meals uses Drizzle ORM for PostgreSQL schema management and migrations.

After configuring the PostgreSQL connection:

### Generate migrations

```bash
npm run db:generate
```

### Apply migrations

```bash
npm run db:migrate
```

### Test database connectivity and repositories

```bash
npm run db:test
```

### Migrate existing JSON data

```bash
npm run db:migrate-json
```

Only execute data migration when you have verified the source data, destination database, and backup strategy.

---

## Available Commands

| Command | Description |
|---|---|
| `npm run build` | Compile TypeScript and bundle frontend assets |
| `npm start` | Build and start the local application server |
| `npm run db:generate` | Generate database migrations |
| `npm run db:migrate` | Apply PostgreSQL migrations |
| `npm run db:migrate-json` | Import JSON persistence data |
| `npm run db:test` | Run PostgreSQL database checks |
| `npm run test:auth` | Authentication and lockout tests |
| `npm run test:financial` | Financial engine and pricing tests |
| `npm run test:pickup` | Pickup synchronisation tests |
| `npm run test:qr` | QR handover and delivery verification tests |
| `npm run sa:sync` | Super Admin credential synchronisation utility |

---

## Testing

The project includes feature-specific test suites covering important operational and backend workflows.

Run individual suites:

```bash
npm run test:auth
npm run test:financial
npm run test:pickup
npm run test:qr
```

The current development verification checkpoint reported successful results for:

- Authentication isolation, lockout, expiry, and reset.
- Financial catalogue, unit economics, and pricing versioning.
- Pickup-point synchronisation and cutoff protection.
- QR handover, concurrency, and audit verification.

Build and test results should be revalidated whenever the codebase changes.

Database-backed tests should use an appropriate development or test database, not an unprotected production database.

---

## Security Considerations

Security-sensitive functionality should be reviewed before production deployment.

Important considerations include:

- Keep credentials and connection strings outside version control.
- Use strong, unique Super Admin credentials.
- Restrict administrative routes and operations.
- Enforce server-side authorization.
- Validate QR handovers on the server.
- Prevent repeated redemption of the same meal pass.
- Apply appropriate session and authentication protections.
- Use HTTPS for deployed environments.
- Maintain database backups and appropriate access permissions.
- Avoid exposing sensitive student or operational information in logs.

A successful test suite does not replace an independent security audit.

---

## Integrations

### Swiggy MCP

Campus Meals integrates with the Swiggy MCP food discovery interface to access supported restaurant and menu discovery functionality.

The integration is intended for discovery and menu-related data.

Campus Meals manages its own campus subscription, ordering, wallet simulation, restaurant coordination, rider assignment, and QR handover workflows.

The integration should not be interpreted as access to Swiggy's internal checkout or payment processing systems.

### Neon PostgreSQL

Neon provides the managed PostgreSQL database infrastructure used by the PostgreSQL persistence mode.

### Vercel

The application includes a Vercel-compatible deployment adapter and API handling.

Deployment requires appropriate runtime compatibility, database configuration, environment variables, and production verification.

---

## Project Structure

```text
campus-meals/
│
├── assets/
│
├── drizzle/
│   ├── meta/
│   └── migrations/
│
├── public/
│
├── src/
│   ├── db/
│   │   ├── repos/
│   │   ├── schema.ts
│   │   └── repositories.ts
│   │
│   ├── server/
│   │   ├── local-server.ts
│   │   ├── portal-auth.ts
│   │   ├── portal-data.ts
│   │   ├── pricing-engine.ts
│   │   ├── financial-reports.ts
│   │   ├── qr-service.ts
│   │   └── rate-limit.ts
│   │
│   ├── ui/
│   │   ├── icons.ts
│   │   ├── qr-scanner.ts
│   │   └── qr-svg.ts
│   │
│   ├── visual/
│   │
│   ├── portal-student.ts
│   ├── portal-rider.ts
│   ├── portal-restaurant.ts
│   ├── portal-admin.ts
│   ├── public-home.ts
│   ├── super-admin.ts
│   └── login.ts
│
├── index.html
├── contact.html
├── login.html
├── portal-student.html
├── portal-rider.html
├── portal-restaurant.html
├── portal-admin.html
├── super-admin.html
├── portal.css
├── super-admin.css
├── package.json
├── drizzle.config.ts
└── README.md
```

*The structure above is a high-level guide. Actual directories and files may evolve as development continues.*

---

## Deployment

The application is designed to support local Node.js development and compatible hosted environments.

Before deploying:

1. Configure the production database.
2. Apply all required database migrations.
3. Set production environment variables.
4. Configure authentication credentials securely.
5. Configure supported external integrations.
6. Build the application.
7. Verify the server and frontend routes.
8. Test authentication, student ordering, restaurant operations, rider handover, and administrative access.
9. Verify persistence and database connectivity.
10. Confirm that secrets and private data are not publicly accessible.

Deployment readiness should be established through an actual live deployment and end-to-end verification.

---

## Limitations and Scope

Campus Meals is an independently developed platform.

The following distinctions are important:

- Wallet and payment-related functionality may use simulated balances and transactions; it should not be treated as real payment processing unless a payment gateway is explicitly integrated.
- Restaurant discovery through Swiggy MCP does not mean Campus Meals processes orders through Swiggy checkout.
- Financial projections depend on configurable assumptions and require real-world validation.
- QR verification depends on the availability and correctness of the backend and database.
- Production deployment requires appropriate infrastructure, security, operational monitoring, and compliance reviews.

---

## Contributing

Contributions, bug reports, and technical suggestions are welcome, subject to repository-owner approval and the project's licensing terms.

### Suggested contribution workflow

1. Fork the repository or create an authorized feature branch.
2. Create a focused branch for your changes.
3. Follow the existing TypeScript and project conventions.
4. Run the build and relevant tests.
5. Review your changes for secrets and unintended files.
6. Submit a pull request describing the implementation and verification.

Please avoid including credentials, private database URLs, personal student data, or generated local files in contributions.

---

## License

**Licensing status: To be confirmed by the repository owner.**

No open-source license should be assumed until an authorized license has been selected and a corresponding `LICENSE` file has been added to the repository.

The MIT License is a suitable candidate if the copyright holders want a permissive license that allows use, modification, and redistribution with attribution and preservation of the license notice.

Third-party dependencies, images, fonts, trademarks, and externally sourced assets remain subject to their respective terms and licenses.

See the repository's `LICENSE` file once the licensing decision has been finalized.

---

## Acknowledgements

Campus Meals builds upon the Node.js, TypeScript, PostgreSQL, Drizzle ORM, and open-source ecosystem.

We acknowledge the developers and maintainers of the libraries, frameworks, and tools used in the project, along with the providers of supported external integrations.

**Campus Meals — Better food coordination for campus life.**
