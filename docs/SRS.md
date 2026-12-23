# Software requirements

Each requirement can be tested, and the last column names what proves it. Backend tests are in
`backend/tests/`, frontend tests are the `*.test.ts` files in `frontend/src/`. "Manual browser check"
means it was clicked through in Chromium and no automated test covers it. "Not verified" means just that.

[SPEC.md](SPEC.md) has the exact rules, [TRD.md](TRD.md) the technical side, [PRD.md](PRD.md) the why.

## Functional requirements

| ID | The system shall | Proven by |
|---|---|---|
| FR-1 | accept origin, destination, departure, load, checkpoint spacing, rest and simulation, and name the field when one is invalid | `test_bad_input_names_the_field` |
| FR-2 | suggest US places as the user types | `test_one_transient_failure_is_retried` (drops places outside the US), manual browser check |
| FR-3 | refuse typed text that isn't a chosen place | Manual browser check |
| FR-4 | read the departure as local time at the origin, or as an exact moment when it carries an offset | `test_departure_is_the_origins_local_time_and_etas_are_local_to_each_place`, `test_a_departure_with_an_offset_means_that_exact_moment` |
| FR-5 | return up to three different routes, fastest first | `test_three_alternatives_need_no_extra_calls`, `test_routes_come_back_fastest_first` |
| FR-6 | drop near-duplicates, long detours and routes that double back | `test_a_duplicate_of_a_longer_route_is_caught`, `test_a_faster_duplicate_replaces_the_slower_one`, `test_routes_that_double_back_or_take_too_long_are_dropped` |
| FR-7 | say so when fewer than three routes were found | `test_notices_say_what_the_plan_could_not_do` |
| FR-8 | try the next routing provider when one fails | `test_an_unreadable_answer_falls_through_to_the_next_provider` |
| FR-9 | place checkpoints every 10, 25 or 50 miles, plus both ends, covering the whole route | `test_spacing_covers_the_route_exactly`, `test_trip_shorter_than_the_interval_has_both_ends` |
| FR-10 | work out each arrival from the router's own times | `test_eta_uses_the_routers_times_not_an_average_speed` |
| FR-11 | add simplified rest breaks only when asked | `test_rest_breaks_are_opt_in`, `test_rest_rules` |
| FR-12 | read the weather for the time the truck arrives | `test_weather_is_read_at_the_eta_not_at_departure`, `test_rain_and_snow_come_from_the_hour_that_contains_the_eta`, `test_wind_is_interpolated` |
| FR-13 | assign risk by the wind, rain and snow table | `test_wind_edges`, `test_rain_edges`, `test_snow_edges` |
| FR-14 | apply both load rules | `test_load_rules`, `test_load_rule_reason_names_the_rule` |
| FR-15 | take a checkpoint's worst condition and say why | `test_worst_condition_wins_and_says_why` |
| FR-16 | mark missing weather unknown, never low | `test_missing_data_is_unknown_not_low`, `test_missing_weather_is_reported_as_unknown`, `test_a_missing_hour_is_unknown_not_zero` |
| FR-17 | rank by no-travel, severe and high miles, then average risk, then time | `test_ranking_order`, `test_small_risk_gap_does_not_cost_hours` |
| FR-18 | explain the recommendation with the deciding rule | `test_reason_names_the_deciding_rule`, `test_reason_owns_up_to_a_slower_pick` |
| FR-19 | advise against departing when every route has no-travel miles | `test_all_no_travel_says_dont_depart_and_names_the_least_bad` |
| FR-20 | decline to choose when most of the best route has no forecast | `test_mostly_unknown_route_is_not_recommended` |
| FR-21 | score departures up to 24 hours later, and only offer ones it accepts | `test_later_departures_show_when_the_storm_clears`, `test_later_departures_stop_at_the_last_one_the_form_accepts` |
| FR-22 | provide 49 hourly frames of risk, wind, rain and snow around the routes, using the same rules | `test_heatmap_agrees_with_the_same_rules_and_covers_48_hours`, `test_heatmap_score_always_agrees_with_the_tier` |
| FR-23 | color the heatmap by tier, and leave places with no forecast clear | `readings get the color of the tier they fall in`, `a place with no forecast stays clear instead of taking its neighbours color` |
| FR-24 | leave no hole where two corridors nearly touch | `test_no_hole_where_two_corridors_nearly_touch` |
| FR-25 | move the truck with the slider, and hold it still during rest | `the truck follows its track and stands still while the driver rests`, `test_track_stands_still_during_rests` |
| FR-26 | label simulated weather, and keep the storm in place for a later departure | `test_simulated_storm_shows_every_tier_and_is_labelled`, `test_picking_a_later_departure_keeps_the_simulated_storm_where_it_was` |
| FR-27 | select routes and checkpoints from the map, the cards, the chart and the table | Checked by script in Chrome |
| FR-28 | warn when routes come from a car profile, or gross weight passes 80,000 lb | `test_notices_say_what_the_plan_could_not_do` |
| FR-29 | keep the trip in the page's address, so refresh, Back and a copied link restore it | `a trip survives the trip through a link`, checked by script in Chrome |
| FR-30 | open the empty form when a link can't be read | `a link with a bad %s opens the empty form` |
| FR-31 | move the clock and the truck to a picked checkpoint, and step to the next or previous one | Checked by script in Chrome |

## Non-functional requirements

| ID | The system shall | Proven by |
|---|---|---|
| NFR-1 | move the heatmap slider at close to 60 frames a second, with no network calls | Measured by script in Chromium, figures in the [README](../README.md) |
| NFR-2 | use at most 180 weather points for the heatmap | `test_grid_stays_in_budget_and_covers_every_route` |
| NFR-3 | keep checkpoint weather inside its point limit by using a coarser grid | `test_too_many_places_snap_to_a_coarser_grid` |
| NFR-4 | fetch shared places once and reuse them from cache | `test_shared_places_are_fetched_once_then_cached` |
| NFR-5 | limit requests per visitor and say when to try again | `test_too_many_trips_are_throttled`, `test_addresses_in_one_ipv6_network_count_as_one_visitor`, details in [SECURITY.md](../SECURITY.md) |
| NFR-6 | keep API keys out of logs and answers | `test_api_key_never_reaches_logs_or_errors` |
| NFR-7 | hide internal details when something breaks | `test_unexpected_errors_dont_leak_details` |
| NFR-8 | retry one transient upstream failure, then fail with a clear error | `test_one_transient_failure_is_retried`, `test_upstream_down_is_a_clean_error`, `test_rate_limit_says_when_to_retry` |
| NFR-9 | refuse weather in units it didn't ask for | `test_refuses_metric_units` |
| NFR-10 | recover without a reload after the server comes back | Manual browser check |
| NFR-11 | fit phones from 320 pixels wide, upright and sideways, without scrolling the page | Checked by script in Chrome with touch |
| NFR-12 | meet WCAG AA text contrast | Lighthouse accessibility score of 100 on the live results page, desktop |
| NFR-13 | work by keyboard, and respect reduced motion | Checked by script in Chrome: arrow keys move the slider and the chart, nothing behind the open panel takes focus, and nothing animates under reduced motion until Play is pressed |
| NFR-14 | never touch the network in tests | A guard in `backend/tests/conftest.py` |
| NFR-15 | work in Safari and Firefox | Checked by script in Firefox and in Safari's engine. Safari itself was opened on an iPhone simulator, not on a real phone |
| NFR-16 | keep answering health checks and place search when every trip slot is taken | `test_a_busy_server_refuses_trips_but_still_answers_the_rest`, `test_one_visitor_cannot_take_every_slot` |
| NFR-17 | give up on a trip's outside calls after 40 seconds | `test_a_trip_stops_calling_out_when_its_time_is_up`, `test_a_slow_trickle_is_given_up_on`, `test_no_part_of_an_answer_can_trickle_past_the_deadline` |
| NFR-18 | stop before the free weather limits, and keep a share for other visitors | `test_the_shared_weather_limit_frees_up_after_a_minute`, `test_one_visitor_gets_a_share_of_the_weather_limit` |
| NFR-19 | refuse calls that another website makes through a visitor's browser | `test_another_website_cannot_spend_the_limits_through_a_browser` |
| NFR-20 | run only its own scripts, and refuse to be framed | Headers checked on the Docker build and on Vercel, `test_answers_carry_security_headers` for the API |
| NFR-21 | limit TomTom calls to 640 a day in each server process, keep a share for other visitors, and use the next router after that | `test_tomtom_calls_stop_before_the_free_plan_does`, `test_one_visitor_cannot_use_every_tomtom_call`, `test_a_used_up_tomtom_limit_sends_the_trip_to_the_next_provider`, `test_one_visitors_used_up_share_doesnt_pick_the_router_for_others` |

## External interfaces

- **People:** a web page. The map needs WebGL 2. Without it, the page says so and the cards and table
  still work.
- **Software:** the HTTP API and the upstream services, both described in [TRD.md](TRD.md).
- **Hardware:** none.

## Constraints and assumptions

- Lower 48 states only, departing within 10 days. Loads from 0 to 60,000 lb.
- The free truck router stops at 1,500 km between the two ends.
- Gross weight is taken as the load plus 35,000 lb.
- No database, accounts or cookies, so a plan isn't stored. A link plans the trip again, and can give a
  different answer once the forecast changes.
