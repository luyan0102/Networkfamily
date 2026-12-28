from __future__ import annotations

ROLE_NAMES = {"admin", "planner", "asset", "ops", "auditor", "viewer"}

PERMISSION_NAMES = {
    "bom:access",
    "design:access",
    "delivery:access",
    "ops:access",
    "alerts:operate",
    "ops:config",
    "assets:access",
    "projects:read",
    "projects:write",
    "projects:archive",
    "files:read",
    "files:write",
    "users:read",
    "users:write",
    "audit:read",
}

# Only these permissions can be granted to roles/users without becoming admin.
# bom:access / design:access / assets:access remain admin-only.
GRANTABLE_PERMISSIONS = {"delivery:access", "ops:config"}

# Every active authenticated user can access the project operations workspace
# and operate alerts by default. Part 1/2/3 remain gated separately.
DEFAULT_AUTHENTICATED_PERMISSIONS = {"ops:access", "alerts:operate"}

ROLE_PERMISSIONS = {
    "admin": set(PERMISSION_NAMES),
    "planner": set(),
    "asset": set(),
    "ops": {"ops:config"},
    "auditor": set(),
    "viewer": set(),
}
