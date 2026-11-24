# STEP 15 — RESTAURANT AGENT (AGT-021) SEPARATE IMPLEMENTATION

## Project
**GeFlow AI — Fast. Smart. Reliable.**

## Objective
Implement AGT-021 — Restaurant Agent, mapped to CAT-021 — Restaurant & Dine-In, as a separate specialized AI agent within the existing GeFlow AI application.

This agent will be the second specialized business-category pilot after the Cafe Agent (AGT-019).

The implementation must use the existing shared 29-agent infrastructure, authorization system, agent registry, configuration framework, execution engine, Shared Tool Gateway, versioning system, and audit infrastructure wherever they are genuinely implemented and operational.

This is a separate Restaurant Agent implementation. Do not merge it with AGT-019 or modify the Cafe Agent's identity, configuration, permissions, or workflows.

---

## 1. STRICT IMPLEMENTATION RULES

Before development:

1. Inspect the actual GeFlow application and its current source code.
2. Inspect the implementation status of Steps 07–14.
3. Verify the existing agent registry, category mapping, versioning, configuration framework, execution engine, Shared Tool Gateway, authorization, audit logging, and Cafe Agent implementation.
4. Inspect existing restaurant-related modules and workflows.
5. Identify which restaurant capabilities are already supported by GeFlow and which are not.
6. Reuse existing business logic and database structures wherever possible.

**Do not assume that a previously prepared prompt means its implementation has been completed. Verify the actual code, database migrations, APIs, tests, and working functionality.**

If a required infrastructure dependency is missing or incomplete:
- Do not bypass it.
- Do not create a duplicate implementation.
- Do not silently implement an earlier roadmap step.
- Document the dependency and its impact.
- Continue only with work that can safely proceed within this step.

### Scope restrictions

- Implement AGT-021 only.
- Do not implement any of the other 28 agents.
- Do not modify AGT-019 Cafe Agent unnecessarily.
- Do not build a new standalone restaurant application.
- Do not create duplicate POS, inventory, recipe, purchasing, supplier, customer, or reporting systems.
- Do not introduce an AI orchestrator or agent-to-agent delegation.
- Do not introduce a new authentication or organization-management system.
- Do not redesign unrelated GeFlow pages or modules.
- Do not deploy to production without explicit authorization.

---

## 2. AGENT IDENTITY AND CATEGORY

| Property | Value |
|---|---|
| Agent ID | AGT-021 |
| Agent Name | Restaurant Agent |
| Category ID | CAT-021 |
| Category Name | Restaurant & Dine-In |
| Agent Type | Specialized Business Agent |
| Product | GeFlow AI |
| Parent Company | Gepard Tech |
| Status | Follow existing registry lifecycle |
| Pilot Type | Separate Restaurant Agent |

The agent must have its own:

- Unique identity and stable agent ID.
- Category association.
- Specialized configuration.
- Capability definitions.
- Authorized tool access.
- Configuration version.
- Execution and audit history.
- Organization and category access boundaries.

Do not reuse AGT-019's agent ID, configuration, or identity.

---

## 3. RESTAURANT AGENT'S CORE RESPONSIBILITIES

The Restaurant Agent should assist authorized restaurant businesses with understanding and managing their existing business operations.

Its primary responsibilities are:

### A. Restaurant Menu Management

Support existing menu-related data and operations:

- Menu item information.
- Menu item descriptions and prices.
- Food categories and subcategories.
- Available menu variants and sizes.
- Menu item availability, if supported.
- Menu pricing analysis.
- Identification of incomplete or inconsistent menu information.
- Recommendations for menu improvements based on actual business data.

Do not create a separate menu database if existing GeFlow products and category structures can represent these records.

### B. Table and Dine-In Operations

Where existing GeFlow functionality supports them, the agent should assist with:

- Table information and table status.
- Table availability.
- Occupied and available table summaries.
- Dine-in order information.
- Orders associated with tables.
- Order status monitoring.
- Table-level sales summaries.
- Identification of delayed or incomplete orders.

Do not invent table-management APIs or database structures. If table management does not currently exist, report it as unsupported rather than creating a new table-management module under this step.

### C. Restaurant Order Management

Use existing POS and order-management services to assist with:

- Order details and summaries.
- Dine-in orders.
- Takeaway orders, if supported.
- Delivery orders, if supported.
- Order item and quantity analysis.
- Order status monitoring.
- Order totals and discounts.
- Order-level sales analysis.
- Identification of unusual or inconsistent order records.

The agent must respect existing order types, statuses, permissions, and business rules.

### D. Recipe and Ingredient Analysis

Use existing recipe/BOM and inventory functionality wherever available.

Responsibilities include:

- Recipe information analysis.
- Ingredient quantity analysis.
- Ingredient cost calculation.
- Recipe cost comparison.
- Ingredient consumption calculations.
- Food cost percentage.
- Gross profit and gross margin analysis.
- Selling price recommendations.
- Ingredient stock availability.
- Recipe-related stock variance analysis, if supported.

Calculations must use actual stored recipe quantities, purchase costs, UoM conversions, and existing rounding policies.

Do not create a second recipe or ingredient management system.

### E. Kitchen Operations

Inspect existing GeFlow functionality before enabling kitchen-related capabilities.

Where supported, assist with:

- Kitchen order summaries.
- Pending order visibility.
- Preparation status.
- Order completion status.
- Delayed order identification.
- Kitchen workload summaries.
- Order status inconsistencies.

Do not create a new Kitchen Display System (KDS), kitchen ticket system, or preparation workflow unless explicitly authorized in a separate step.

### F. Inventory and Ingredient Stock

Use existing inventory services to analyze:

- Ingredient availability.
- Current stock quantities.
- Stock consumption.
- Low-stock items.
- Stock movement.
- Stock discrepancies.
- Expiry information, where relevant and supported.
- Ingredient demand based on historical sales.
- Potential stock shortages.

The agent must not directly manipulate inventory records outside authorized business services.

### G. Purchasing and Supplier Analysis

Use existing purchasing and supplier functionality to assist with:

- Ingredient purchasing history.
- Supplier price comparisons.
- Purchase cost trends.
- Purchase quantity analysis.
- Supplier performance summaries, if relevant data exists.
- Reorder recommendations.
- Ingredient purchasing requirements.

Any purchase creation, modification, or submission must follow existing authorization and approval rules.

### H. Restaurant Sales and Reporting

Provide analysis based on actual GeFlow records:

- Daily sales.
- Weekly and monthly sales.
- Sales by menu item.
- Sales by food category.
- Sales by order type.
- Best-selling and slow-selling items.
- Revenue trends.
- Discounts and refunds.
- Ingredient costs.
- Gross profit and margin.
- Average order value.
- Table-level sales, where supported.
- Restaurant performance summaries.

Clearly distinguish revenue, gross profit, net profit, and other financial metrics. Do not label gross profit as net profit.

---

## 4. RESTAURANT-SPECIFIC CONFIGURATION

Create a dedicated configuration for AGT-021 using the existing Agent Configuration Framework.

Configuration should support:

- Restaurant business identity.
- Restaurant category association.
- Supported order types.
- Supported operational capabilities.
- Menu analysis settings.
- Recipe and ingredient analysis settings.
- Inventory analysis settings.
- Purchasing analysis settings.
- Reporting capabilities.
- Authorized tool IDs.
- Read-only versus write permissions.
- Approval requirements.
- Response preferences.
- Configuration version references.

Only configure capabilities that are supported by the actual application and existing contracts.

Do not enable unsupported tools or fabricate configuration values.

The resolved configuration must be immutable and tied to the correct agent configuration version during execution.

---

## 5. CAPABILITY AND PERMISSION BOUNDARIES

Separate the agent's capabilities into three operational categories:

### Read and Analyze

Examples:
- Read menu information.
- Read order records.
- Analyze sales.
- Inspect recipe costs.
- Review stock levels.
- Compare supplier prices.
- Generate business insights.

These operations must still respect organization, category, role, and resource permissions.

### Recommend

Examples:
- Recommend menu price adjustments.
- Identify high-cost recipes.
- Recommend ingredient reorder quantities.
- Identify slow-selling menu items.
- Recommend reducing avoidable ingredient wastage.
- Identify operational inefficiencies.

Recommendations must be based on actual available information and clearly identify assumptions.

### Write or Execute

Examples, only where supported:
- Update an authorized menu item.
- Update an authorized product price.
- Perform an approved order operation.
- Create an authorized purchasing record.

All write operations must use the Shared Tool Gateway and existing approval policies.

The agent must never execute a consequential operation merely because a user requested analysis or a recommendation.

No direct database writes, unrestricted ORM access, raw SQL, privileged credential exposure, or bypassing of the Tool Gateway.

---

## 6. AI RESPONSE BEHAVIOR

The Restaurant Agent should respond as a professional restaurant operations and business analysis assistant.

Its responses should be:

- Clear and understandable.
- Based on actual GeFlow data.
- Relevant to restaurant operations.
- Accurate in calculations.
- Transparent about missing information.
- Explicit about assumptions.
- Clear about whether an action was recommended, approved, executed, or rejected.

Example user requests:

1. "Aaj ki total restaurant sales kitni hain?"
2. "Mujhe top 10 best-selling menu items dikhao."
3. "Kis menu item ka food cost sab se zyada hai?"
4. "Meri recipes ka ingredient cost calculate karo."
5. "Current stock ke mutabiq kitni servings prepare ho sakti hain?"
6. "Milk aur chicken ki purchasing prices compare karo."
7. "Pichlay month ke muqablay is month ki sales compare karo."
8. "Mujhe slow-selling menu items identify kar ke do."
9. "Dine-in aur takeaway sales ka comparison karo, agar dono order types available hain."
10. "Restaurant ke liye ingredient reorder recommendations do."

These are behavioral examples, not permission to create unsupported business modules.

If the requested data is unavailable, the agent must say so instead of fabricating an answer.

---

## 7. DATA ISOLATION AND SECURITY

Enforce all existing security requirements:

- Organization-level isolation.
- Category-level access.
- Agent identity validation.
- User membership and role validation.
- Capability-level authorization.
- Tool-level authorization.
- Resource ownership checks.
- Approval validation for consequential writes.
- Execution audit logging.

AGT-021 must only access the restaurant organization's authorized records.

It must not access:
- Another organization's restaurant data.
- Another category's restricted records.
- Unauthorized customer or supplier information.
- Cafe Agent private configuration or execution context.
- Other agents' private memory or execution context.

Do not introduce cross-agent access or delegation.

All authorization must be enforced on the backend, not merely hidden in the frontend.

---

## 8. USER INTERFACE INTEGRATION

Inspect the current GeFlow AI interface and the Cafe Agent pilot's existing integration pattern.

Reuse the existing agent interaction interface wherever suitable.

If the architecture already supports category-specific agent selection, integrate AGT-021 into that established pattern.

The Restaurant Agent should be identifiable as:

**Restaurant Agent — AGT-021**

Its interface should present only capabilities that are genuinely implemented and authorized.

Do not build a separate dashboard or redesign the existing application.

Do not add non-functional buttons, placeholder actions presented as working features, or fake analytics.

---

## 9. TESTING AND ACCEPTANCE CRITERIA

Create and execute tests for the Restaurant Agent.

### A. Agent Identity Tests
- Correct agent ID.
- Correct category ID.
- Correct configuration.
- Correct registry retrieval.
- No identity collision with AGT-019.

### B. Authorization Tests
- Authorized restaurant organization access.
- Unauthorized organization rejection.
- Category mismatch rejection.
- Unauthorized tool rejection.
- Unauthorized write rejection.
- Approval enforcement.
- Cross-organization isolation.

### C. Menu and Order Tests
- Menu information retrieval.
- Menu price analysis.
- Order summaries.
- Order totals.
- Order status interpretation.
- Order type filtering where supported.

### D. Recipe and Ingredient Tests
- Recipe cost calculations.
- Ingredient quantity calculations.
- UoM conversions.
- Food cost percentage.
- Gross profit and margin.
- Stock availability calculations.
- Missing ingredient and invalid quantity handling.

### E. Inventory and Purchasing Tests
- Stock retrieval.
- Ingredient consumption analysis.
- Supplier price comparison.
- Reorder recommendations.
- Purchasing permission checks.

### F. Reporting Tests
- Daily sales.
- Monthly sales.
- Menu item sales ranking.
- Order type comparison where supported.
- Revenue and gross profit distinction.
- Missing or incomplete data handling.

### G. Regression Tests
Verify that the implementation does not break:

- Existing GeFlow POS.
- Inventory.
- Products and categories.
- UoM.
- Recipe/BOM.
- Purchasing.
- Suppliers.
- Customers.
- Reporting.
- Existing Cafe Agent (AGT-019).
- Existing authentication and authorization.

Use isolated development/test data. Never modify actual customer records for testing.

Record results using:

- PASS
- FAIL
- BLOCKED
- UNSUPPORTED
- NOT TESTED

Do not silently fix unrelated bugs discovered during testing.

---

## 10. IMPLEMENTATION DELIVERABLES

At completion, provide:

1. Restaurant Agent implementation summary.
2. Files and components created or modified.
3. Database migrations and schema changes, if any.
4. APIs and services integrated.
5. Registry and category mapping verification.
6. Configuration details and version references.
7. Supported capabilities.
8. Unsupported capabilities and reasons.
9. Tool Gateway integration details.
10. Authorization and security implementation.
11. UI integration details.
12. Test cases and results.
13. Regression test results.
14. Known issues and limitations.
15. Deployment status.

Provide evidence from the actual implementation and tests. Do not claim a feature is complete based only on UI appearance or generated placeholder data.

---

## 11. FINAL SCOPE CONTROL

This step is ONLY for implementing the Restaurant Agent (AGT-021).

Do not proceed to:
- Other agents.
- Central AI orchestrator.
- Agent-to-agent delegation.
- Multi-agent collaboration.
- New model training.
- New AI engine integrations unrelated to this agent.
- New restaurant business modules outside the approved scope.
- Production deployment without authorization.

### Completion rule

After implementing and testing AGT-021:

1. Provide the complete implementation report.
2. List all completed and incomplete acceptance criteria.
3. Report blockers and unsupported functionality.
4. Confirm whether existing GeFlow modules and AGT-019 remain unaffected.
5. Stop all further development.

**Do not start Step 16 or any subsequent roadmap step until the user explicitly authorizes it.**