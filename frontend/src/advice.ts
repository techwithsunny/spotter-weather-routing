import type { Plan, RouteOption } from './api'
import { duration } from './format'

/** How another route compares with the recommended one, in the driver's terms. */
function comparison(route: RouteOption, best: RouteOption) {
  const minutes = Math.round((route.elapsed_s - best.elapsed_s) / 60)
  const time = minutes
    ? `${duration(Math.abs(minutes) * 60)} ${minutes < 0 ? 'faster' : 'slower'} than route ${best.id}`
    : `as fast as route ${best.id}`
  return `Route ${route.id}: ${time}. Average risk ${route.average_risk.toFixed(1)} of 4, against ${best.average_risk.toFixed(1)}.`
}

/** Why the recommended route wins, or what picking this one instead would mean. */
export function explain(plan: Plan, route: RouteOption) {
  const best = plan.routes.find(({ id }) => id === plan.recommendation.route_id)!
  return route === best ? plan.recommendation.reason : comparison(route, best)
}
