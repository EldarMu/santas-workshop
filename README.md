# Santa’s Workshop — Learn LLM Inference Engineering

**[Play in your browser → https://eldarmu.github.io/santas-workshop/](https://eldarmu.github.io/santas-workshop/)**

I started an inference engineering role in July, and my way of learning is making things that help others learn. **Santa’s Workshop** is a 3D factory game built to turn LLM serving concepts into physical, countable mechanical intuitions that transfer directly to real inference engineering.

You start with one tiny press and 90 in-game days (90 minutes) to out-engineer two live rival workshops running the exact same discrete-event simulator on identical traffic. By default, everything stays in cozy North Pole language so anyone can build intuition without hitting an acronym wall — and one toggle inside the **Guide** (`Real Terms: OFF / ON`) flips the entire UI straight into real serving terminology (`TTFT`, `TPOT`, `PagedAttention`, `Radix Prefix Caching`, `Chunked Prefill`, `TP`, `P/D Disaggregation`, `EP`, `EPLB`).

> *If an inference engineer shows this game to their kid and says "this is what I do at work, I'm one of the research elves," I'd be pretty happy with the outcome.*

---

## The Stakes: Live vLLM & SGLang Rivals

Inference engineering is organizing compute hardware to run LLMs — upgrading hardware, models, topologies, and engine features to serve high-quality responses fast and steadily.

You aren't playing in a vacuum. Across the snowy village sit two live rival workshops running the **exact same discrete-event simulator** on the exact same traffic stream:

- **Vixen’s Mill** *(vLLM V1-inspired)* — `8 × Glacier 40` (`H200 · 40p`) running unified continuous-batching, elastic paged, chunked-prefill, prefix-caching replicas.
- **Snowglobe Works** *(SGLang-inspired)* — `8 × Glacier 40` (`H200 · 40p`) running a `5P:3D` disaggregated Prefill/Decode pool with Radix prefix caching and prefix-affinity routing.

Neither rival is a strawman, and you can press `F2` / `F3` (or click right into either building) at any time to watch their floor run, inspect their cabinets, and compare their live charts.

---

## How Every Workshop Station Maps to Real LLM Serving

| Workshop Contraption | Real Inference Concept | What You Physically See on the Floor |
|---|---|---|
| **Elves & Wish Letters** | Requests, Queues & Timeouts | Each elf brings a wish letter yielding 1+ gifts for their sled, has variable patience (overhead icons warn near timeout), and faces a hard indoor waiting-room cap. High quality and fast service organically grow traffic; falling behind cools demand. |
| **First Toy Wait vs. Between Toys** | **TTFT** vs. **TPOT** | Multi-gift sleds separate time-to-first-token (first gift stamped) from inter-token latency (steady pacing between consecutive gifts on the same attempt). |
| **Letter Cutters** | **Tokenizers** (CPU stage) | Slices letters into 2–4 symbol wish strips (`Star`, `Fir`, `Bell`, `Heart`). Fast compared to a press, but forgetting to scale cutters still bottlenecks your entire workshop. |
| **Wrapping Bench & Gift Tiers** | **Detokenizer & Response Quality** | Raw toys convert into wrapped gifts spanning 7 visible quality tiers — from squat kraft paper & crooked twine up to starry sapphire & gold foil — so players care about output quality instead of blindly chasing raw token speed. |
| **Toy Presses & Cabinet Cubbies** | **GPUs & Physical VRAM** | Each press (`Snowflake 24`, `Blizzard 24`, `Glacier 40`, `Aurora 56`) is a physical wall of normalized HBM pages (`24p / 24p / 40p / 56p`) with independent memory-bandwidth and compute scaling. |
| **Cabinet Slot Colors** | **Weights vs. KV Cache** | Top emblem rows are permanent model weights. Below is KV cache: blank beige = free VRAM, pale red = active in-flight KV, green = finished prompt openings kept warm for reuse. Every slot read during a forward step flashes warm orange. |
| **Amber vs. Green Lamp** | **Prefill vs. Decode (Roofline)** | Reading a new wish strip (**Prefill**, amber lamp) is compute-bound; stamping toys one by one (**Decode**, green lamp) is memory-bandwidth-bound. |
| **Drop Bar → Propped Gate** | **Static → Continuous Batching** | A brass wave-bar literally drops across the intake tray during static batches, blocking waiting strips even after shorter sleds finish. Continuous batching props the gate open so new requests slide in on every step. |
| **Indexed Addressing** | **PagedAttention & Elastic KV** | Removes contiguous-slot fragmentation by scattering one request's KV across any free cubbies with matching color tags, unlocking elastic on-demand KV allocation and real newest-victim preemption + recomputation under pressure. |
| **Measured Feeding** | **Chunked Prefill** | Without chunking, full prompts enter active decode steps and visibly stall every in-flight sled (spiking TPOT). Measured Feeding caps prefill tokens per mixed step so you can trade TTFT against smooth decode pacing — or let the localized per-press autotuner adapt for you. |
| **Compact Moulds** | **Weight Quantization** | Shrinks Rudolph-70B (`36 → 24` slots) and Kringle-MoE (`48 → 36` slots), freeing KV headroom and speeding up memory-bound decode at a visible gift-quality tradeoff. |
| **Saved Openings** | **Radix Prefix Caching** | Warm green cubbies live in a real compressed radix trie with reference-counted multi-owner pages and leaf-first LRU eviction. Matching openings snap a second owner tag onto shared slots and skip prefill. |
| **Double-Impression Tiles** | **FP8 KV Cache Packing** | Splits each KV cubby to hold 2 symbols — halving KV footprint and KV read bandwidth, with real tradeoffs: 2-token aligned prefix hits and a slight FP8 quality drop. |
| **Dispatch Arch** | **Cache-Aware Request Routing** | Starts at Round Robin, unlocks Load-Aware routing (queued compute + corridor travel time), and then Prefix-Affinity routing (steering letters toward presses already holding matching green openings). |
| **Independent / Linked / Prepare→Make** | **DP / TP / P-D Disaggregation** | Run independent **Data-Parallel** replicas, link 2+ rooms in lockstep **Tensor Parallelism** (with sub-floor AllReduce carriers), or split into **Prefill / Decode pools** shipping copper KV cassettes overhead — where a bad P:D ratio visibly stalls under backpressure. |
| **Kringle-MoE & Specialists** | **MoE, EP, Overlap & EPLB** | Shared diamond trunk + 4 sparse symbol specialists (`Star`, `Fir`, `Bell`, `Heart`). **Expert Parallelism** distributes specialists across rooms with genuine **microbatch overlap**. Because prompt openings follow a skewed Zipf curve, hot specialists organically saturate until you deploy **Redundant Hot Experts (EPLB)** onto cooler rooms. |
| **Works Disks & Test Jig** | **Production DevOps & Canary Rollouts** | Researched press updates ship on copper disks with a real defect chance. Fleet-wide rollouts risk halting every room; a **Canary Probe** soaks on 1 room, auto-rolls back faulty builds, and accelerates promotion once verified clean. |
| **2× Snow Squalls** | **Traffic Bursts** | Periodic squalls double arrival rates and stack elves two columns deep outside — exposing bad P:D ratios, tight KV headroom, and decode jitter that look fine at calm load. |

---

## Under the Hood (Simulator & Web Architecture)

- **Deterministic Discrete-Event Engine (`src/sim/`):** Pure TypeScript port of the simulation kernel using a seeded `blake2b` PRNG so the player, Vixen’s Mill, and Snowglobe Works run identical physics and arrival streams.
- **Calibrated Roofline Timing:** Step duration is `overhead + max(weight_and_kv_memory_time, compute_time)`. Because wish strips are 2–4 tokens so players can literally read them on the belts, decode arithmetic uses a calibrated scaling factor (`0.2`) so prefill stays compute-bound and decode stays memory-bandwidth-bound — reproducing the real Sarathi-Serve TTFT-vs-TPOT chunking tradeoff even on short strips.
- **Real Radix Trie & Zipf Traffic:** Prompt openings draw from a Zipf distribution (`s = 1.15`) over all 16 two-symbol pairs rather than canned templates, feeding a compressed radix trie (`src/sim/radix.ts`) with multi-owner reference counting and leaf-first LRU eviction, while organically creating MoE hot-expert skew.
- **Clean Metrics & Localized Autotuning:**
  - Server-side **TPOT** (`serve_gaps`) tracks only consecutive tokens within an uninterrupted attempt (never contaminated by retry backoff, discarded outputs, or re-prefill).
  - **Throughput** reports useful goodput (raw stamped outputs minus discarded outputs from retries/timeouts).
  - **Autotuning** tracks KV preemption and allocation-failure pressure per press group (so one cramped GPU never throttles healthy ones) and prints a concise explanation whenever it adjusts a setting.
- **Zero-Backend WebGL2 Front End (`src/render/`):** Built with TypeScript, Three.js, and Vite (`base: './'`). Uses GPU-instanced skeletal elf animation, instanced press cabinet slots/latches/emblems, merged static diorama geometry, and a depth-guarded orthographic tilt-shift shader targeting smooth 60 FPS on consumer hardware. Saves, preferences, local Hall of Fame, and 12 Playstyle Awards persist in `localStorage` with JSON save export/import.

---

## Controls & Shortcuts

- **Camera:** `WASD` or Drag to pan · Mouse Wheel to zoom · `Q / E` rotate · `T` tilt · `V` wall cutaway mode · `F1–F4` jump between workshops & Santa’s Sleigh · `Home` Village Map
- **Workshop:** `B` Build Press · `R` Research & Rollouts · `P` (or `M`) Blueprints & Topology · `C` Performance Charts · `L` Season Standings · `H` Guide & Real Terms Toggle · `Space` Pause · `1 / 2 / 3` Speed · `X` Mute · `F5` Save · `F7` FPS Meter

---

## Local Development

```bash
npm install
npm run dev
```

### Production Build

```bash
npm run build
npm run preview
```

Static output is emitted to `dist/` with relative asset paths (`base: './'`) and deploys automatically to GitHub Pages via `.github/workflows/deploy.yml`.
