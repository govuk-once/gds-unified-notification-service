import { BaseError } from '@common/models/Errors/BaseError';

export class ConflictError extends BaseError {
  constructor(errors?: string[], message?: string) {
    super(errors ?? [], message);
    this.statusCode = 409;
    this.name = 'Conflict';
  }
}
