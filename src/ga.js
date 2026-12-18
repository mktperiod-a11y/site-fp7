// 방문 통계(구글 애널리틱스 4). 측정 ID와 운영 주소는 이 스크립트 태그의 data 속성으로 받는다.
// 운영 주소가 아니면(로컬·미리보기) 아무것도 불러오지 않고 보내지 않는다.
(() => {
  const me = document.currentScript;
  const id = me && me.dataset.id;
  if (!id || location.hostname !== me.dataset.host) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", id);
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
  document.head.append(tag);

  // 웹하드 바로가기: 누른 페이지에서 go_service를 한 번 보낸다. 링크는 새 탭으로 열려 이 페이지가 남아 있고,
  // GA4는 기본으로 beacon(keepalive)으로 보낸다. transport_type을 넣으면 이벤트 매개변수로 남아 넣지 않는다.
  // 이동 페이지(go/)에는 이 스크립트가 없어 두 번 가지 않는다.
  const send = (e) => {
    if (e.type === "auxclick" && e.button !== 1) return;
    const a = e.target instanceof Element ? e.target.closest("a[data-go]") : null;
    if (!a) return;
    const d = a.dataset;
    const params = { service: d.go, placement: d.place, link_type: d.link };
    if (d.rank) params.rank = Number(d.rank);
    window.gtag("event", "go_service", params);
  };
  document.addEventListener("click", send, true);
  document.addEventListener("auxclick", send, true);
})();
