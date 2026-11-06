export class DomainError extends Error {
  constructor(
    public readonly code: "not_found" | "outside_board" | "conflict" | "invalid_state",
    message: string,
  ) {
    super(message);
  }
}
