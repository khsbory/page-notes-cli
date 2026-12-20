# page-notes-cli

> 브라우저 없이 HTML만 읽어 가볍게 동작하며, 본문이 비면 본문급 iframe을 한 단계까지 따라가 추출합니다. 자바스크립트로 나중에 채우는 페이지는 빈 결과가 나올 수 있고, 로그인·유료 페이지는 지원하지 않습니다.

네이버 블로그 PC 주소는 같은 글의 공개 모바일 주소로 바꿔 읽습니다. 이 전용 경로와 별개로 일반 프레임 규칙만 켠 시험에서도 같은 글 3개의 본문을 확인했습니다.

[한국어](#ko) · [English summary](#en)

<a id="ko"></a>

## 무엇을 하는 도구인가요?

웹페이지의 주요 내용을 추출해 노트로 저장하는 도구입니다. 공식 Web Clipper 엔진(Defuddle)이 메뉴·광고·사이드바·댓글을 덜어내고 고른 주요 내용을 제목·원문 주소·날짜와 함께 저장합니다. 여기서 **본문**은 이렇게 자동 선별된 영역입니다. 원문 전체를 복사하는 방식이 아니므로 일부 요소가 남거나 내용이 빠질 수 있습니다. 중요한 부분은 저장 후 원문과 대조하세요. 기본 저장에는 AI나 API 키가 필요하지 않습니다. 저장된 노트를 외부 AI에 읽히거나 요약시키는 일은 별개의 단계입니다.

- **가져오는 것:** 공개 HTML에서 추출한 주요 텍스트, 제목, 원문 주소, 날짜, 추출 과정에서 보존된 문단·표·목록·링크 등. 날짜가 없으면 발행일을 알 수 없으며 저장일은 별도로 기록합니다.
- **남을 수 있는 것:** 관련 기사 목록, 이미지 캡션, 이미지 링크, 링크 카드, 메뉴 일부. 노트에 글이 깔끔하게 남도록 iframe과 인라인 SVG 코드는 기본으로 빼지만 코드 블록의 예시는 보존합니다. `--keep-iframes`와 `--keep-svg`는 각각 마크업을 남기는 옵션이며 프레임 탐색 범위를 바꾸지 않습니다.
- **못 가져오는 것:** 조건을 만족하지 않는 iframe, iframe 안에 또 들어 있는 문서, JavaScript 실행 후 나타나는 본문, 로그인·유료·공개 접근 차단 페이지, 이미지에만 들어 있는 글자. 링크된 다른 문서·댓글 페이지를 연달아 읽지 않습니다.

프레임은 본문이 비거나 매우 짧을 때만 확인합니다. 정적 HTML에 `src`가 있는 본문 후보를 최대 2개 요청하며, 작은 프레임과 광고·좋아요 등 위젯 후보는 제외합니다. 그중 충분한 텍스트가 확인된 첫 문서를 사용하고 원문 주소는 실제로 읽은 문서의 주소로 기록합니다. 원래 페이지와 프레임 모두 공개 주소에만 요청합니다. 모든 프레임을 찾거나 본문 전체를 보장하지는 않습니다.

## 설치와 실행

Node.js 24 이상, npm, Git이 필요합니다. 공식 추출/템플릿 코드는 고정된 Git 리비전을 빌드할 때 가져옵니다. 빌드 이후 CLI는 브라우저 없이 공개 HTML 주소를 직접 읽습니다. npm 전역 설치는 필요 없습니다.

```sh
npm ci --ignore-scripts
npm run build
npm test
node dist/page-notes.mjs --help
```

`--vault`는 이미 존재하는 보관 폴더입니다. 생략하면 실행한 작업 폴더를 사용합니다. 기본 템플릿은 보관 폴더 아래 `Web Clips`에 새 노트를 만듭니다. 같은 이름이 있으면 번호를 붙이며 기존 파일은 바꾸지 않습니다. 다음 공개 주소는 동작 확인용 예시입니다.

```sh
node dist/page-notes.mjs 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html' --vault .
node dist/page-notes.mjs 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html' --stdout
```

`--stdout`은 Markdown을 출력하고 파일을 저장하지 않습니다. 성공 저장은 `저장: 경로`, 실패는 `실패: 이유`를 반환합니다. `--templates`에 단일 템플릿 JSON, 여러 JSON이 있는 폴더 또는 확장의 설정 내보내기 파일을 지정할 수 있습니다. `--template`에 정확한 이름을 함께 주면 URL 트리거 대신 해당 템플릿을 사용합니다. `create` 동작만 지원합니다. 직접 만든 짧은 예시는 [예시 템플릿](examples/title-and-text.json)에 있습니다.

프롬프트 변수가 있는 템플릿은 값을 모두 갖추기 전까지 파일을 쓰지 않습니다. 코드 `3`과 `needs_values` JSON을 받으면 신뢰하는 템플릿의 칸만 채웁니다. 각 문자열 값과 응답의 `receipt`를 담은 JSON 객체를 `--values`로 넘깁니다. 예: `{"_receipt":"직전 receipt","slot_0":"채운 값"}`. `--values -`로 표준 입력, `--values '@values.json'`으로 파일을 사용할 수도 있습니다. CLI 자체는 모델을 호출하지 않습니다.

### 에이전트에서 사용

[Claude Code 예시](skills/claude-code/page-note/SKILL.md)는 사용하려는 작업 폴더의 `.claude/skills/page-note/SKILL.md`에, [Hermes 예시](skills/hermes/page-note/SKILL.md)는 활성 Hermes 프로필의 `skills/productivity/page-note/SKILL.md`에 복사합니다. 각 환경에서 노트를 저장할 폴더는 사용자가 지정하세요.

## 확인한 범위

공개 URL 8개에서 확인했습니다. ZD넷·머니투데이·데일리안 기사 각 1개, 공개 네이버 블로그 글 3개(SmartEditor ONE), W3C WCAG Understanding 기술 문서 1개입니다. 네이버 외 프레임은 미시간대 공개 주문 안내 1페이지에서 프레임을 열고 텍스트를 추출하는 동작만 확인했습니다. 이 표본은 사이트 전체나 다른 글의 완전성을 보장하지 않습니다. 일부 HTML 구조는 정적 페이지라도 본문으로 인식하지 못할 수 있습니다. 공개본에는 실험 원문 대신 합성 예제와 오프라인 회귀 테스트만 들어 있습니다.

## 라이선스와 저작권

이 프로그램은 [MIT](LICENSE)입니다. 빌드에 쓰이는 외부 컴포넌트의 출처와 라이선스 원문은 [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES.txt)에 있습니다. 소프트웨어 라이선스가 수집한 글의 재배포 권한을 주지는 않습니다. 개인 노트와 원문 참고용으로 사용하고, 원저작자 허락이나 재배포를 허용하는 라이선스 없이 타인의 글을 재배포하지 마세요. 원문의 권리는 원저작자에게 있습니다.

Obsidian은 Dynalist Inc.의 상표이며 이 프로젝트는 비공식입니다.

[맨 위로](#page-notes-cli)

<a id="en"></a>

## English summary

Extract the main content of a public static HTML page into a Markdown note, without a browser or AI model. An extractor selects likely main content; this is **not** a lossless page copy. If the result is empty or very short, the tool can try up to two likely content iframes, one level deep. It does not execute JavaScript, sign in or bypass paywalls. Public Naver Blog desktop links use the corresponding mobile URL by default. Captions, link cards and related links may remain. Inline SVG and iframe tags are removed by default while code blocks are preserved.

With Node.js 24+, npm and Git, run `npm ci --ignore-scripts`, `npm run build`, and `npm test`. Try `node dist/page-notes.mjs --help`. Use `--stdout` for no-write output or `--vault` for an existing notes directory. See the [Claude Code example](skills/claude-code/page-note/SKILL.md) and [Hermes example](skills/hermes/page-note/SKILL.md). Use third-party content for personal reference; do not redistribute without permission. Obsidian is a trademark of Dynalist Inc. This project is unofficial.

[Back to Korean instructions](#ko)
