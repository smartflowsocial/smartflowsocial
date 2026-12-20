import { mock } from "node:test";

import { fixtureTime } from "./fixture-time.mjs";

mock.timers.enable({ apis: ["Date"], now: fixtureTime });
