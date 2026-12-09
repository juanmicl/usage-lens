declare module "bun:sqlite" { export class Database { constructor(path: string, options?: { readonly?: boolean }); query(sql: string): { all(...params: unknown[]): unknown[] }; close(): void } }
