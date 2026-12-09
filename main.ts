// First-minute flow sniper — pump.fun 6H paper sprint (make.fun).
// Strategy lives in strategy.ts; this file only wires it to the replay harness.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
