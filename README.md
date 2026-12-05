# GeFlow — Retail POS, Inventory & Business Operations Platform

**GeFlow** is a cloud-enabled business operating system engineered by **Gepard Techs** for pharmacies, retail stores, supermarkets, fashion boutiques, wholesale distributors, and multi-branch warehouses.

It unifies point-of-sale checkout, real-time inventory tracking, supplier purchasing, customer credit ledgers (Udhar / Khata), multi-currency billing, role-based staff management, and profit analytics into a single web workspace.

---

## About the Project

Traditional retail counters and warehouses rely on disconnected spreadsheets, manual paper registers, or rigid legacy billing tools that lose track of batch numbers, cost margins, and multi-branch stock movements.

**GeFlow** (built and maintained by **Gepard Techs**) solves this with:

- **Point of Sale (POS) Terminal**: Fast barcode lookup, product variant matrix selection, custom discounts, split/multi-method payments (Cash, Card, Digital Wallets, Store Credit), held orders, and 58mm/80mm thermal receipt printing.
- **Inventory & Stock Control**: Multi-unit-of-measure (UoM) tracking, batch numbers, expiry-date monitoring, automated low-stock and out-of-stock alerts, and bulk CSV/XLSX catalog import & export.
- **Purchases & Supplier Restocking**: Purchase order and supplier invoice entry with automatic stock replenishment and FIFO/cost-basis margin calculation.
- **Customer Credit (Udhar / Khata) & Returns**: Track customer credit balances, collect partial payments, issue customer returns with automatic inventory restock, and review full transaction histories.
- **Multi-Branch & Role-Based Team Access (RBAC)**: Operate multiple store locations under one account with isolated permissions for Owners, Managers, Cashiers, and Inventory Clerks.
- **Financial Reports, Analytics & Invoices**: Real-time net profit summaries, COGS, daily/monthly ledger exports (CSV/PDF), subscription billing, and referral/affiliate partner management.
- **Platform Administration Panel**: Centralized admin controls for users, businesses, pricing plans, plan limits, payment gateways, currency settings, announcements, support tickets, and system logs.

---

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Radix UI, Lucide Icons, Recharts, Motion
- **Backend**: Node.js, Express 5, TypeScript (`tsx` in development, `esbuild` bundle in production)
- **Database & Auth**: Supabase (PostgreSQL, Row-Level Security, Auth, Realtime, Edge Functions)
- **Document & Data Tooling**: `jsPDF` (PDF invoices), `papaparse` & `xlsx` (CSV/Excel catalog import/export)
- **Testing**: Vitest, Testing Library, ESLint

---

## Integrations

GeFlow supports modular third-party and infrastructure integrations configured via environment variables and admin settings:

1. **Supabase (Database, Authentication, Realtime & Edge Functions)**
   - Handles user authentication (`/login`, `/signup`, `/auth/callback`, `/reset-password`), tenant-isolated data storage, and live cross-tab/cross-device synchronization for platform settings, currency updates, and store inventory.
   - Server-side proxy (`/api/supabase-proxy`) and service-role admin helpers ensure reliable database operations.
2. **Stripe & PayPal Payment Gateways**
   - Supports live and sandbox subscription checkout (`@stripe/react-stripe-js`, `@stripe/stripe-js`, `@paypal/react-paypal-js`), saved payment methods, and server-side webhook verification (`/api/*`).
   - Gateway credentials can be configured via environment variables (`STRIPE_*`, `PAYPAL_*`) or securely managed from the Admin Payments settings.
3. **Multi-Currency & Live FX Rates**
   - Fetches live USD-based exchange rates via `open.er-api.com` (with server conversion endpoints `/api/currency/rates`, `/api/currency/convert`, and Supabase Edge Function support).
   - Admin currency updates propagate dynamically across active sessions and browsers.
4. **GeCore Business Assistant & Product Intelligence**
   - Optional server-side integration with Google Gemini (`@google/genai` via `GEMINI_API_KEY`) and OpenAI (`OPENAI_API_KEY`) for store analytics Q&A, multilingual support, and product catalog verification.
   - Includes offline/deterministic fallback analytics so store operations never depend on external AI uptime.
5. **Thermal Printers & Barcode Hardware**
   - Works out-of-the-box with standard USB/Bluetooth HID barcode scanners and 58mm/80mm thermal receipt printers through browser print stylesheets (`58mm`/`80mm` ESC/POS OS print drivers).
   - **Verified Supported Receipt Printers**: Epson TM-T88V / TM-T88VI / TM-T20III, Star Micronics TSP143III / TSP654II, Xprinter XP-58IIH / XP-80C / XP-N160II, Munbyn ITPP047, Rongta RP80 / RP58.
   - **Verified Supported Barcode Scanners (USB/Bluetooth HID keyboard-wedge)**: Zebra DS2208 / DS2278 / LS2208, Honeywell Voyager 1200g / 1450g / 1950g, Datalogic QuickScan QD2430, Tera HW0002 / D5100, Netum NT-1228BC.

---

## How to Use

### 1. Prerequisites

- **Node.js** 20+ and **npm**
- A **Supabase** project (URL, Anon/Publishable key, and Service Role key)
- Optional keys for **Stripe**, **PayPal**, and **Gemini / OpenAI** depending on enabled integrations

### 2. Environment Setup

Copy `.env.example` to `.env` and configure your environment values:

```sh
cp .env.example .env
```

Key variables in `.env.example`:

- `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_ANON_KEY` / `VITE_SUPABASE_PROJECT_ID`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only; never expose in client code)
- `VITE_APP_URL` and `APP_URL` (canonical domain for auth callbacks and referral links)
- `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_WEBHOOK_SECRET`, `PAYPAL_MODE`
- `GEMINI_API_KEY` (optional, server-side only)

### 3. Install & Run Locally

```sh
# Install dependencies
npm install

# Start the Express + Vite full-stack server on port 3000
npm run dev
```

Open `http://localhost:3000` in your browser.

### 4. Production Build & Start

```sh
# Build client bundle (dist/) and server bundle (dist/server.cjs)
npm run build

# Run production server
NODE_ENV=production npm start
```

### 5. Linting & Tests

```sh
npm run lint
npm test
```

### 6. Using the Application Workflow

1. **Create an Account & Business Workspace**: Sign up at `/signup`, verify your session, and complete the store setup wizard (`/setup/business`) with your business category, address, tax rate, and currency.
2. **Add or Import Inventory**: Go to **Dashboard → Inventory** to add individual products, size/color/pack variants, batch numbers, and expiry dates—or bulk import via CSV/XLSX.
3. **Process Counter Sales (POS)**: Open **Dashboard → POS**, scan barcodes or search products, select payment method (Cash, Card, Wallet, or Customer Credit), apply tax/discounts, and print a thermal receipt.
4. **Record Supplier Purchases & Returns**: Log incoming supplier deliveries under **Purchases** to auto-increment stock and update cost margins, and handle customer refunds/replacements under **Returns**.
5. **Invite Team Members & Monitor Profits**: Add cashiers, managers, or inventory clerks under **Team**, and review real-time sales, low-stock alerts, and net margins from **Dashboard** and **Reports**.

---

## Ownership

**GeFlow** is a product of **Gepard Techs** (`https://gepardtechs.com`).  
© 2026 Gepard Techs. All rights reserved.
