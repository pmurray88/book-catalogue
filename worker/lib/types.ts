export type Role = "owner" | "editor" | "viewer";

export interface User {
  id: string;
  email: string;
  name: string | null;
}

export type AppEnv = {
  Bindings: Env & { COVERS?: R2Bucket; ADMIN_EMAIL?: string; RESEND_API_KEY?: string; GOOGLE_BOOKS_API_KEY?: string; DEV_SHOW_LINK?: string };
  Variables: { user: User; sessionId: string };
};
