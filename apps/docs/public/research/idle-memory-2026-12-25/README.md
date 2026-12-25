# Idle memory of Postdot releases, December 25, 2026

[Read the article](/blog/postdot-idle-memory-december/).

- `samples.csv`: every reading. `mem_bytes` is the container's memory without the file cache the
  kernel can drop, as `docker stats` shows it. `swap_bytes` is what the host moved to swap, and
  `anon_bytes` the process memory alone, both from the kernel's accounts (cgroup v2).
- `runs.csv`: for each installation, the time until `/ready` answered, the time to create its
  posts, and the size of its database.
- `measure.ts`: the script. `bun measure.ts <rounds> [case,case]`. It makes and removes
  containers and volumes named `postdot-footprint-*`, and nothing else. It reads
  `/sys/fs/cgroup/system.slice`, so it needs Linux with cgroup v2 and Docker's systemd driver.

## Cases

`<release>-empty` is a new installation. `0.12.0-5000` holds 5,000 scheduled posts and was
restarted. `<release>-used` holds them too, then answers a script that reads the web files, ten
times the first thousand posts, 300 of them in the editor, the report and the channels. All wait
one minute, then are read 16 times, five seconds apart. Three rounds each.

## Host

AMD Ryzen 7 5800X, 32 GB, Linux 7.3, Docker 29.10.2. A session ran two to four installations side
by side, with other programs on the machine. The swap was empty throughout.

## Images

- 0.1.0-alpha.7: `ghcr.io/postdot/postdot@sha256:83d27b3d17fcdde437b9821441c2277dd16b55cba316f0e1399f7e11acf3474f`
- 0.5.0: `ghcr.io/postdot/postdot@sha256:706619a949e0f2229da46fe9d88af86263cdc214642e3d31b7b6aff1c55839d2`
- 0.6.0: `ghcr.io/postdot/postdot@sha256:b4e3bd310af3dc3db4cab99291715c5defa61d07c57d0c8ac118744856b382fa`
- 0.7.0: `ghcr.io/postdot/postdot@sha256:d837279907132b87143cec47e7c6eca53046549201621d06e3ac2bcdb6ac440c`
- 0.8.0: `ghcr.io/postdot/postdot@sha256:0b57f311b92b625fde09a70422017467e1b203879aa2632cb97dba4048171510`
- 0.9.1: `ghcr.io/postdot/postdot@sha256:6a882df14b636e9ae62c81d0580a8b4efba04272ce6e44ac76603d758edf3996`
- 0.10.0: `ghcr.io/postdot/postdot@sha256:ad216b7f2986bd03eb83b0af162f176022f75376a0745c95659803e4268f34cb`
- 0.11.1: `ghcr.io/postdot/postdot@sha256:34e26468c848f59e9dcf8c90505b17bde33821eb80f5c287d338e0dd4ae4dd1a`
- 0.12.0: `ghcr.io/postdot/postdot@sha256:0fc3461118b4e72218bb23b8be37343db985551dc9433d2505ac7f6b1e1eac23`
