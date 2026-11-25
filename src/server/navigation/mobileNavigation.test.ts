/**
 * @vitest-environment node
 */
import http from "http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../../../server.impl";
import { mobileNavigationService } from "./mobileNavigationService";
import { adminAgentManagementService } from "../agents/adminAgentManagementService";
import { buildDefaultMobileNavConfig } from "../../shared/mobileNavigationRegistry";

const SUPER_ADMIN_HDR = {
  "x-user-id": "adm_super_nav_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const READONLY_ADMIN_HDR = {
  "x-user-id": "adm_readonly_nav_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const NORMAL_USER_HDR = {
  "x-user-id": "user_owner_01",
  "x-user-email": "owner@storetest.com",
  "content-type": "application/json",
};

let server: http.Server;
let baseUrl = "";

async function apiReq(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: any
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

beforeAll(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  mobileNavigationService.resetCacheForTests();
  adminAgentManagementService.clearAdminPermissionOverrides();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mobileNavigationService.resetCacheForTests();
  adminAgentManagementService.clearAdminPermissionOverrides();
  adminAgentManagementService.setAdminRoleForUser("adm_readonly_nav_01", "read_only_admin");
});

describe("Mobile Navigation Backend & RBAC API Tests", () => {
  it("loads safe 5-item default configurations for user and admin scopes", async () => {
    const userRes = await apiReq("GET", "/api/mobile-navigation/config?scope=user", NORMAL_USER_HDR);
    expect(userRes.status).toBe(200);
    expect(userRes.json.config.scope).toBe("user");
    expect(userRes.json.config.navigation_position).toBe("bottom");
    expect(userRes.json.config.navigation_items.map((i: any) => i.label)).toEqual([
      "Home",
      "Products",
      "Quick Add",
      "POS",
      "Scan",
    ]);

    const adminRes = await apiReq("GET", "/api/mobile-navigation/config?scope=admin", SUPER_ADMIN_HDR);
    expect(adminRes.status).toBe(200);
    expect(adminRes.json.config.scope).toBe("admin");
    expect(adminRes.json.config.navigation_items.map((i: any) => i.label)).toEqual([
      "Overview",
      "Users",
      "Agents",
      "Quick",
      "Menu",
    ]);
  });

  it("enforces strict RBAC: rejects unauthenticated (401), normal users (403), and read_only_admin writes (403)", async () => {
    // Unauthenticated
    const unauthAdmin = await apiReq("GET", "/api/admin/mobile-navigation");
    expect(unauthAdmin.status).toBe(401);

    const unauthAdminScope = await apiReq("GET", "/api/mobile-navigation/config?scope=admin");
    expect(unauthAdminScope.status).toBe(401);

    // Normal business owner cannot read or write admin mobile navigation
    const userAdminGet = await apiReq("GET", "/api/admin/mobile-navigation", NORMAL_USER_HDR);
    expect(userAdminGet.status).toBe(403);

    const userAdminScope = await apiReq("GET", "/api/mobile-navigation/config?scope=admin", NORMAL_USER_HDR);
    expect(userAdminScope.status).toBe(403);

    const userAdminPut = await apiReq(
      "PUT",
      "/api/admin/mobile-navigation/user",
      NORMAL_USER_HDR,
      buildDefaultMobileNavConfig("user")
    );
    expect(userAdminPut.status).toBe(403);

    // read_only_admin can READ management page snapshot, but CANNOT save or reset
    const roGet = await apiReq("GET", "/api/admin/mobile-navigation", READONLY_ADMIN_HDR);
    expect(roGet.status).toBe(200);
    expect(roGet.json.permissions.canRead).toBe(true);
    expect(roGet.json.permissions.canWrite).toBe(false);

    const roPut = await apiReq(
      "PUT",
      "/api/admin/mobile-navigation/user",
      READONLY_ADMIN_HDR,
      buildDefaultMobileNavConfig("user")
    );
    expect(roPut.status).toBe(403);

    const roReset = await apiReq("POST", "/api/admin/mobile-navigation/admin/reset", READONLY_ADMIN_HDR);
    expect(roReset.status).toBe(403);
  });

  it("rejects invalid routes, cross-scope items, script injection, unsupported icons, and >5 active items", async () => {
    const baseUser = buildDefaultMobileNavConfig("user");

    // 1. Arbitrary external URL / mismatched route
    const badRoute = clone(baseUser);
    badRoute.navigation_items[0].route = "https://evil.example.com/phish";
    const r1 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, badRoute);
    expect(r1.status).toBe(400);

    // 2. Cross-scope admin route injected into user config
    const crossScope = clone(baseUser);
    crossScope.navigation_items[0].catalog_id = "admin_users";
    crossScope.navigation_items[0].route = "/admin/users";
    const r2 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, crossScope);
    expect(r2.status).toBe(400);

    // 3. JavaScript / XSS payload in label
    const xssLabel = clone(baseUser);
    xssLabel.navigation_items[0].label = "<script>alert(1)</script>";
    const r3 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, xssLabel);
    expect(r3.status).toBe(400);

    // 4. Unsupported icon identifier
    const badIcon = clone(baseUser);
    (badIcon.navigation_items[0] as any).icon = "NonExistentEvilIcon";
    const r4 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, badIcon);
    expect(r4.status).toBe(400);

    // 5. > 5 active items
    const sixItems = clone(baseUser);
    sixItems.navigation_items.push({
      id: "item-user_reports",
      catalog_id: "user_reports",
      label: "Reports",
      icon: "FileText",
      type: "route",
      route: "/dashboard/reports",
      action_id: null,
      order: 5,
      enabled: true,
      allowed_roles: ["owner", "admin", "manager", "cashier"],
      allowed_categories: [],
      required_permissions: ["reports"],
    });
    const r5 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, sixItems);
    expect(r5.status).toBe(400);

    // 6. Unregistered quick action
    const badQa = clone(baseUser);
    badQa.quick_actions.push({
      id: "qa-evil",
      action_id: "run_shell",
      label: "Shell",
      icon: "Settings",
      route: "/admin/settings",
      order: 9,
      enabled: true,
      allowed_roles: ["owner"],
      allowed_categories: [],
    });
    const r6 = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, badQa);
    expect(r6.status).toBe(400);
  });

  it("saves user & admin configs independently, increments versions, handles 409 conflicts, records audit logs, and resets safely", async () => {
    const userDraft = buildDefaultMobileNavConfig("user");
    userDraft.navigation_position = "top";
    userDraft.navigation_items[0].label = "Overview";

    const saveUser = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, {
      ...userDraft,
      expected_version: 1,
    });
    expect(saveUser.status).toBe(200);
    expect(saveUser.json.config.navigation_position).toBe("top");
    expect(saveUser.json.config.configuration_version).toBe(2);
    expect(saveUser.json.audit.action).toBe("update");

    // Admin config remains untouched at v1 and bottom
    const adminCheck = await apiReq("GET", "/api/mobile-navigation/config?scope=admin", SUPER_ADMIN_HDR);
    expect(adminCheck.status).toBe(200);
    expect(adminCheck.json.config.navigation_position).toBe("bottom");
    expect(adminCheck.json.config.configuration_version).toBe(1);

    // Concurrent stale version update fails with 409
    const staleUpdate = await apiReq("PUT", "/api/admin/mobile-navigation/user", SUPER_ADMIN_HDR, {
      ...userDraft,
      expected_version: 1,
    });
    expect(staleUpdate.status).toBe(409);

    // Reset restores defaults and bumps version to 3
    const resetRes = await apiReq("POST", "/api/admin/mobile-navigation/user/reset", SUPER_ADMIN_HDR);
    expect(resetRes.status).toBe(200);
    expect(resetRes.json.config.navigation_position).toBe("bottom");
    expect(resetRes.json.config.configuration_version).toBe(3);

    const snapshot = await apiReq("GET", "/api/admin/mobile-navigation", SUPER_ADMIN_HDR);
    expect(snapshot.status).toBe(200);
    expect(snapshot.json.auditLogs.length).toBeGreaterThanOrEqual(2);
  });

  it("protects barcode lookup endpoint against unauthenticated requests", async () => {
    const unauth = await apiReq("POST", "/api/mobile-navigation/lookup-barcode", {}, {
      businessId: "biz-1",
      code: "123456",
    });
    expect(unauth.status).toBe(401);
  });
});

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}
