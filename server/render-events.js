// Only clients asking for jobs=changes can reuse a previous queue. Key it by
// response so every new connection (including reconnects) gets a full snapshot.
export function renderEvents() {
  const previous = new WeakMap();
  return {
    compact(res) { previous.set(res, null); },
    send(clients, data) {
      const jobs = JSON.stringify(data.jobs);
      let full, short;
      for (const res of clients) {
        if (previous.get(res) === jobs) {
          short ??= `event: renders\ndata: ${JSON.stringify({ ...data, jobs: undefined })}\n\n`;
          res.write(short);
        } else {
          full ??= `event: renders\ndata: ${JSON.stringify(data)}\n\n`;
          res.write(full);
          if (previous.has(res)) previous.set(res, jobs);
        }
      }
    },
  };
}
