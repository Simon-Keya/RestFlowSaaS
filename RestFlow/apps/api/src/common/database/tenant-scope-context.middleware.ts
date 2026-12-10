import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { TenantScopeContext } from './tenant-scope-context';

/** Initializes an isolated AsyncLocalStorage scope for every HTTP request. */
@Injectable()
export class TenantScopeContextMiddleware implements NestMiddleware {
  use(_request: Request, _response: Response, next: NextFunction): void {
    TenantScopeContext.run(() => next());
  }
}
