# Simple Todo

A minimal, single-user todo app with an OLED black interface and JSON file storage. Completed todos are kept and can be shown or hidden. Undo and redo history is stored on the server in a sidecar JSON file.

## Configure and run

Requires Node.js 18 or newer. Copy the blank environment template and fill in the values:

```sh
cp .env.example .env
```

Set `PORT` and `HOST`. `TODO_FILE` is optional and chooses where todo data is stored. Leave a value blank to use the built-in default (`PORT=3000`, `HOST=0.0.0.0`, and `todos.json` beside `server.js`). Values supplied by the host environment override `.env`.

Start the app:

```sh
npm start
```

Open `http://localhost:3000` (or your configured port). For browser installation on Android, serve the app over HTTPS.

## Start automatically with systemd

The repository includes `simple-todo.service`. It uses this project path and loads `.env`. Set up `.env` first, then install and enable the service:

```sh
sudo cp simple-todo.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now simple-todo
```

Check or follow the service logs:

```sh
sudo systemctl status simple-todo
sudo journalctl -u simple-todo -f
```

The unit currently points to `/home/deyan/dev/simple-todo` and `/usr/bin/node`. Edit those paths in `simple-todo.service` if you deploy the project elsewhere.
