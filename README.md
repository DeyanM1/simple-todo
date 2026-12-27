# Simple Todo

A minimal, single-user todo app with an OLED black interface and JSON file storage. Completed todos are kept and can be shown or hidden.

## Run

Requires Node.js 18 or newer. From this directory:

```sh
npm start
```

Open `http://localhost:3000`. Set `PORT` to change the listening port, or `TODO_FILE` to choose where the JSON data file is stored. By default, todos are saved in `todos.json` beside `server.js`.

The server binds to `0.0.0.0` by default so it can be reached over the network. Restrict network access at your firewall or set `HOST=127.0.0.1` if it should only be available locally.
