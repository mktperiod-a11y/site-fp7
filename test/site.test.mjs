import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cols, PLACEHOLDER } from "../bin/compose.mjs";

function build(env) {
  const out = mkdtempSync(join(tmpdir(), "site-"));
  execFileSync("node", ["bin/compose.mjs"], { env: { ...process.env, OUT_DIR: out, ...env }, stdio: "pipe" });
  return out;
}

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

const custom = build({ SITE_URL: "https://example.org" });
const hosted = build({ SITE_URL: "https://someone.github.io/project" });
const local = build({});
const ranking = JSON.parse(readFileSync("data/ranking.json", "utf8"));
const vendors = JSON.parse(readFileSync("data/vendors.json", "utf8")).filter((v) => v.status !== "excluded");

test("공개 수와 이동 페이지", () => {
  const html = readFileSync(join(custom, "index.html"), "utf8");
  // 순위표 줄: entry 클래스가 있고 열 이름 줄·순위 밖 줄이 아닌 li (클래스 순서와 무관하게 센다)
  const rows = [...html.matchAll(/<li class="([^"]*)"/g)].map((m) => m[1].split(/\s+/)).filter((c) => c.includes("entry") && !c.includes("entry--other") && !c.includes("entry--head")).length;
  const computable = ranking.weeks.at(-1)?.entries.length ?? 0;
  assert.equal(rows, Math.min(10, computable));
  const go = existsSync(join(custom, "go")) ? readdirSync(join(custom, "go")) : [];
  assert.equal(go.length, vendors.filter((v) => v.url).length);
  for (const id of go) {
    const page = readFileSync(join(custom, "go", id, "index.html"), "utf8");
    assert.match(page, /noindex,nofollow/);
    const v = vendors.find((x) => x.id === id);
    assert.ok(!page.includes(v.url), "공식 주소가 그대로 들어 있음");
    if (v.go) assert.ok(!page.includes(v.go), "제휴 주소가 그대로 들어 있음");
  }
});

test("결과물에 내부 파일·주석·자리표시가 없다", () => {
  for (const f of walk(custom)) {
    const rel = f.slice(custom.length + 1);
    assert.doesNotMatch(rel, /^(data|bin|test|src|\.github)\/|CLAUDE\.md|package/);
    if (!/\.(html|css|txt|xml)$/.test(f)) continue;
    const text = readFileSync(f, "utf8");
    assert.ok(!text.includes("<!--"), `HTML 주석 ${rel}`);
    assert.ok(!/(?<!\/)\/\*/.test(text), `CSS 주석 ${rel}`);
    assert.ok(!text.includes(PLACEHOLDER), `자리표시 ${rel}`);
    text.split("\n").forEach((line, i) => assert.ok(cols(line) <= 140, `줄 길이 ${rel}:${i + 1} (${cols(line)})`));
  }
});

test("GitHub 기본 주소면 절대 주소와 sitemap을 쓰지 않는다", () => {
  assert.ok(!existsSync(join(hosted, "sitemap.xml")));
  for (const f of walk(hosted)) {
    if (!/\.(html|css|txt|xml)$/.test(f)) continue;
    const text = readFileSync(f, "utf8");
    assert.ok(!/github\.io/.test(text), `계정 주소 ${f.slice(hosted.length)}`);
  }
  assert.ok(existsSync(join(custom, "sitemap.xml")));
  assert.match(readFileSync(join(custom, "robots.txt"), "utf8"), /Sitemap: https:\/\/example\.org\/sitemap\.xml/);
});

test("로컬 빌드는 자리표시 주소를 쓴다", () => {
  assert.ok(readFileSync(join(local, "index.html"), "utf8").includes(PLACEHOLDER));
});

test("페이지마다 제목·설명·보안 정책", () => {
  const titles = new Set();
  for (const f of walk(custom).filter((x) => x.endsWith(".html"))) {
    const html = readFileSync(f, "utf8");
    const rel = f.slice(custom.length + 1);
    assert.match(html, /http-equiv="Content-Security-Policy"/, rel);
    assert.match(html, /name="referrer" content="no-referrer"/, rel);
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
    if (/noindex/.test(html)) continue;
    const title = html.match(/<title>\s*([\s\S]*?)\s*<\/title>/)[1].replace(/\s+/g, " ");
    const desc = html.match(/name="description"\s+content="([\s\S]*?)"/)[1].replace(/\s+/g, " ");
    assert.ok(title.length >= 30 && title.length <= 60, `제목 길이 ${rel} ${title.length}`);
    assert.ok(desc.length >= 80 && desc.length <= 150, `설명 길이 ${rel} ${desc.length}`);
    assert.ok(!titles.has(title), `제목 중복 ${rel}`);
    titles.add(title);
  }
});

test("404는 색인하지 않는다", () => {
  assert.match(readFileSync(join(custom, "404.html"), "utf8"), /name="robots" content="noindex"/);
});

test("인라인 style·script는 모두 그 페이지 CSP 해시와 맞는다", async () => {
  const { createHash } = await import("node:crypto");
  for (const dir of [custom, hosted, local]) {
    for (const f of walk(dir).filter((x) => x.endsWith(".html"))) {
      const html = readFileSync(f, "utf8");
      const csp = (html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/) ?? [])[1]?.replace(/\s+/g, " ") ?? "";
      for (const [, tag, body] of html.matchAll(/<(style|script)>([\s\S]*?)<\/\1>/g)) {
        const hash = createHash("sha256").update(body).digest("base64");
        assert.ok(csp.includes(`'sha256-${hash}'`), `${f.slice(dir.length)}: <${tag}> 해시가 CSP에 없음`);
      }
    }
  }
});

test("404는 어느 주소에서든 첫 화면으로 돌아가는 링크가 있고 도메인을 쓰지 않는다", () => {
  const html = readFileSync(join(hosted, "404.html"), "utf8");
  assert.match(html, /href="\/project\/"/);
  assert.ok(!html.includes("someone.github.io"), "github.io 404에 도메인이 들어감");
  assert.match(readFileSync(join(custom, "404.html"), "utf8"), /href="https:\/\/example\.org\/"/);
});

test("사이트 확인 링크는 모두 이동 페이지가 있다(공식 주소 없는 업체는 링크를 만들지 않음)", async () => {
  const { cpSync, writeFileSync } = await import("node:fs");
  const data = mkdtempSync(join(tmpdir(), "data-"));
  cpSync("data", data, { recursive: true });
  const top = new Set((ranking.weeks.at(-1)?.entries ?? []).slice(0, 10).map((e) => e.id));
  const list = JSON.parse(readFileSync(join(data, "vendors.json"), "utf8"));
  const target = list.find((v) => v.status === "active" && !top.has(v.id));
  if (target) delete target.url;
  writeFileSync(join(data, "vendors.json"), JSON.stringify(list));
  for (const dir of [custom, build({ SITE_URL: "https://example.org", DATA_DIR: data })]) {
    for (const f of walk(dir).filter((x) => x.endsWith(".html"))) {
      for (const [, id] of readFileSync(f, "utf8").matchAll(/href="[^"]*go\/([^/"]+)\/"/g)) {
        assert.ok(existsSync(join(dir, "go", id, "index.html")), `${f.slice(dir.length)}: go/${id}/ 이동 페이지 없음`);
      }
    }
  }
});

test("방문 통계는 자기 도메인 빌드에만 붙고 이동 페이지에는 없다", () => {
  const home = readFileSync(join(custom, "index.html"), "utf8");
  const head = home.slice(0, home.indexOf("</head>")).replace(/\s+/g, " ");
  assert.ok(head.indexOf("assets/ga.js") > head.indexOf("</title>"), "통계 스크립트가 제목 뒤에 없음");
  assert.match(head, /data-id="G-[A-Z0-9]+"/);
  assert.match(head, /data-host="example\.org"/);
  assert.match(head, /script-src 'self' https:\/\/www\.googletagmanager\.com/);
  assert.match(head, /connect-src https:\/\/\*\.google-analytics\.com/);
  assert.ok(!/googletagmanager\.com\/gtm\.js|GTM-/.test(home), "GTM 컨테이너가 들어감");
  assert.ok(existsSync(join(custom, "assets", "ga.js")));
  for (const id of readdirSync(join(custom, "go"))) {
    const page = readFileSync(join(custom, "go", id, "index.html"), "utf8");
    assert.ok(!page.includes("ga.js") && !page.includes("google"), `go/${id}/에 통계가 붙음`);
  }
  for (const dir of [hosted, local]) {
    for (const f of walk(dir).filter((x) => x.endsWith(".html"))) assert.ok(!readFileSync(f, "utf8").includes("ga.js"), `${f.slice(dir.length)}: 운영 밖 빌드에 통계`);
    assert.ok(!existsSync(join(dir, "assets", "ga.js")));
  }
});

test("바로가기 링크는 모두 go_service 매개변수를 가진다", () => {
  const places = new Set(["ranking_list", "others_list", "benefit_card", "deal_card", "detail_box"]);
  let n = 0;
  for (const f of walk(custom).filter((x) => x.endsWith(".html"))) {
    const html = readFileSync(f, "utf8").replace(/\n\s*/g, " ");
    for (const [tag] of html.matchAll(/<a [^>]*href="[^"]*go\/[^"]+\/"[^>]*>/g)) {
      n++;
      const id = tag.match(/href="[^"]*go\/([^/"]+)\/"/)[1];
      assert.match(tag, new RegExp(`data-go="${id}"`), tag);
      assert.ok(places.has(tag.match(/data-place="([^"]+)"/)?.[1]), tag);
      assert.match(tag, /data-link="(affiliate|normal)"/, tag);
      const rank = tag.match(/data-rank="([^"]+)"/)?.[1];
      if (rank !== undefined) assert.ok(Number(rank) >= 1 && Number(rank) <= 10, tag);
    }
  }
  assert.ok(n > 0);
});

test("개인정보처리방침 페이지가 있고 모든 페이지 바닥글에서 이어진다", () => {
  assert.ok(existsSync(join(custom, "privacy", "index.html")));
  for (const f of ["index.html", "benefits/index.html", "criteria/index.html", "terms/index.html"]) {
    assert.match(readFileSync(join(custom, f), "utf8"), /href="[^"]*privacy\/"/, f);
  }
  assert.match(readFileSync(join(custom, "sitemap.xml"), "utf8"), /privacy\//);
});
