import { HttpProblem } from "../../shared/http/problem.js";

// One answer for a missing resource and for one the actor cannot reach, so the
// second discloses nothing.
export function notFound(): HttpProblem {
  return new HttpProblem(
    404,
    "Not Found",
    "The requested resource was not found.",
  );
}
