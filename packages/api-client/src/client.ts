import type { paths } from './types';

export interface ClientConfig {
  baseUrl?: string;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
}

/** The verbs the contract uses. */
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** The verbs actually declared for a path (`get?: never` means it has none). */
type DeclaredMethods<P extends keyof paths> = {
  [M in keyof paths[P]]: paths[P][M] extends undefined ? never : M;
}[keyof paths[P]] &
  HttpMethod;

type Operation<P extends keyof paths, M extends keyof paths[P]> = paths[P][M];

type JsonOf<T> = T extends { content: { 'application/json': infer C } } ? C : never;
type OrUnknown<T> = [T] extends [never] ? unknown : T;

type RequestBody<Op> = Op extends { requestBody: infer RB } ? JsonOf<RB> : never;
type SuccessBody<Op> = Op extends { responses: { 200: infer Ok } } ? OrUnknown<JsonOf<Ok>> : unknown;
type PathParams<Op> = Op extends { parameters: { path?: infer P } } ? P : never;
type QueryParams<Op> = Op extends { parameters: { query?: infer Q } } ? Q : never;

export interface RequestOptions<P extends keyof paths, M extends keyof paths[P]> {
  /** Values for `{param}` segments in the path. */
  pathParams?: PathParams<Operation<P, M>>;
  /** Query string parameters. */
  query?: QueryParams<Operation<P, M>>;
  /** JSON request body. */
  body?: RequestBody<Operation<P, M>>;
}

export class DocForumClient {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly credentials: RequestCredentials;

  constructor(config: ClientConfig = {}) {
    this.baseUrl = config.baseUrl ?? 'http://localhost:4000';
    this.headers = { 'Content-Type': 'application/json', ...config.headers };
    this.credentials = config.credentials ?? 'include';
  }

  /** Call any endpoint in the contract; `path`, `query` and `body` are typed from it. */
  async request<P extends keyof paths, M extends DeclaredMethods<P>>(
    method: M,
    path: P,
    options: RequestOptions<P, M> = {},
  ): Promise<SuccessBody<Operation<P, M>>> {
    const url = this.baseUrl + fill(path, options.pathParams) + queryString(options.query);
    const response = await fetch(url, {
      method: method.toUpperCase(),
      headers: this.headers,
      credentials: this.credentials,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return (response.status === 204 ? undefined : await response.json()) as SuccessBody<Operation<P, M>>;
  }
}

function fill(path: string, params?: Record<string, string>): string {
  if (!params) return path;
  return path.replace(/\{([^{}]+)\}/g, (_, key) => encodeURIComponent(params[key] ?? ''));
}

function queryString(query?: Record<string, unknown>): string {
  if (!query) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) search.append(key, String(value));
  }
  return search.size ? `?${search}` : '';
}

export default DocForumClient;
