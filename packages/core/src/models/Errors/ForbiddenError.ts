import { BaseError } from '@common/models/Errors/BaseError';

export class ForbiddenError extends BaseError {
  constructor(errors?: string[], message?: string) {
    super(errors ?? [], message);
    this.statusCode = 403;
    this.name = 'ForbiddenError';
  }
}
