const paths={
expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
shrink:'M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5',
json:'M9 3H7a2 2 0 0 0-2 2v4l-3 3 3 3v4a2 2 0 0 0 2 2h2 M15 3h2a2 2 0 0 1 2 2v4l3 3-3 3v4a2 2 0 0 1-2 2h-2',
time:'M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 0 1 19 0 M12 6.5V12l4 2.5',
jwt:'M12 2 3.5 5v6c0 5 4 9 8.5 11 4.5-2 8.5-6 8.5-11V5L12 2Z M8.5 11.5l2.5 2.6 4.8-5',
calc:'M6 2.5H18Q20 2.5 20 5V19Q20 21.5 18 21.5H6Q4 21.5 4 19V5Q4 2.5 6 2.5Z M8 7h8 M8 11h.1m3.9 0h.1m3.9 0h.1 M8 14.5h.1m3.9 0h.1m3.9 0v3.5 M8 18h.1m3.9 0h.1',
diff:'M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h6 M14 3h6a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-6 M12 4v16M6 12h3m6 0h3m-1.5-1.5v3',
pin:'m15 3 6 6-2.7.8-4.4 4.4.3 3.6-8-8 3.6.3 4.4-4.4L15 3ZM10.2 13.8 3 21',
close:'M6 6l12 12M18 6 6 18',history:'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',plus:'M5 12h14M12 5v14',
copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-1-1-1H5q-2 0-2 2v9q0 1 1 1h1',
enter:'M20 5v8H4m5-5-5 5 5 5',delete:'M4 6h16M10 10v7m4-7v7M6 6l1 15h10l1-15M9 6V3h6v3',calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18',
pause:'M9 5v14M15 5v14',play:'M7 4l12 8-12 8Z',prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7'};
export const icon=n=>'<svg aria-hidden="true" class="i" stroke="currentColor" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75"><path d="'+paths[n]+'"/></svg>';
export const ib=(n,label,act,cls='')=>'<button class="icon '+cls+'" title="'+label+'" aria-label="'+label+'" data-do="'+act+'">'+icon(n)+'</button>'
export const btn=(label,a,c='mini')=>'<button class="'+c+'" data-do="'+a+'">'+label+'</button>';

export function text(tag, value, className="") {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}
