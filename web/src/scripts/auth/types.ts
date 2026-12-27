// auth.ts 拆出的类型定义（纯搬移）

export type AuthChangeEvent = 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED';

export interface AuthUser {
  id: string;
  email?: string;
  display_name?: string;
  public_id?: string | null;
  is_admin?: boolean;
  user_metadata?: {
    full_name?: string;
    name?: string;
    [k: string]: unknown;
  };
}

export type User = AuthUser;

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  passport_token?: string;
  user: AuthUser;
}

export interface DbError {
  message: string;
  code: string;
  status?: number;
}

export interface DbResult<T = any> {
  data: T | null;
  error: DbError | null;
  status: number;
}

export interface DbQueryBuilder<T = any> extends PromiseLike<DbResult<T>> {
  headers: Headers;
  select(cols?: string): DbQueryBuilder<T>;
  insert(values: object | Array<object>): DbQueryBuilder<T>;
  upsert(
    values: object | Array<object>,
    opts?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): DbQueryBuilder<T>;
  update(values: object): DbQueryBuilder<T>;
  delete(): DbQueryBuilder<T>;
  eq(col: string, val: unknown): DbQueryBuilder<T>;
  lte(col: string, val: unknown): DbQueryBuilder<T>;
  match(obj: Record<string, unknown>): DbQueryBuilder<T>;
  order(col: string, opts?: { ascending?: boolean }): DbQueryBuilder<T>;
  range(from: number, to: number): DbQueryBuilder<T>;
  limit(n: number): DbQueryBuilder<T>;
  single(): DbQueryBuilder<T>;
  maybeSingle(): DbQueryBuilder<T>;
  setHeader(key: string, value: string): DbQueryBuilder<T>;
  throwOnError(): DbQueryBuilder<T>;
}

export interface DbClient {
  from(table: string): DbQueryBuilder<any>;
  rpc(fn: string, args?: Record<string, unknown>): DbQueryBuilder<any>;
  functions: {
    invoke(name: string, opts?: { body?: unknown; headers?: Record<string, string> }): Promise<DbResult<any>>;
  };
  auth: {
    getSession(): Promise<{ data: { session: AuthSession | null }; error: DbError | null }>;
    setSession(input: { access_token: string; refresh_token: string; expires_at?: number; passport_token?: string; user?: AuthUser }): Promise<{ data: { session: AuthSession | null }; error: DbError | null }>;
    signOut(): Promise<{ error: DbError | null }>;
    onAuthStateChange(cb: (event: AuthChangeEvent, session: AuthSession | null) => void): { data: { subscription: { unsubscribe(): void } } };
  };
}
