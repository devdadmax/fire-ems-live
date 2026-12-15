export class FeedContractError extends Error {
  override readonly name = 'FeedContractError';
}

export class FeedHttpError extends Error {
  override readonly name = 'FeedHttpError';
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
