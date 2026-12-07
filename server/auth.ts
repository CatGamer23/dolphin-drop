const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "change-me-in-env";
const ACTIVE_TOKEN = crypto.randomUUID();

export function verifyAdminLogin(password: string): string | null {
  if (
    typeof password === "string" &&
    password.length > 0 &&
    password === ADMIN_PASSWORD
  ) {
    return ACTIVE_TOKEN;
  }
  return null;
}

export function isAdminRequest(req: Request): boolean {
  const header = req.headers.get("authorization") || "";
  return header === `Bearer ${ACTIVE_TOKEN}`;
}
