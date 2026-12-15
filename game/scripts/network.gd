extends Node

signal auth_result(success: bool, message: String, username: String)
signal chat_received(username: String, message: String)
signal connection_changed(connected: bool, online: int)
signal remote_position(username: String, position: Vector3)

const API_URL := "https://az-life-rp-api.onrender.com"
var http: HTTPRequest
var socket := WebSocketPeer.new()
var token := ""
var username := ""
var _request_pending := false
var _was_connected := false

func _ready() -> void:
	http = HTTPRequest.new()
	http.timeout = 20.0
	add_child(http)
	http.request_completed.connect(_on_auth_completed)

func register_account(user: String, password: String) -> void:
	_auth_request("/api/auth/register", user, password)

func login(user: String, password: String) -> void:
	_auth_request("/api/auth/login", user, password)

func _auth_request(path: String, user: String, password: String) -> void:
	if _request_pending:
		auth_result.emit(false, "Sorğu davam edir, gözlə.", "")
		return
	var clean_user := user.strip_edges()
	if clean_user.length() < 3 or password.length() < 8:
		auth_result.emit(false, "İstifadəçi adı ən azı 3, şifrə ən azı 8 simvol olmalıdır.", "")
		return
	_request_pending = true
	var headers := PackedStringArray(["Content-Type: application/json"])
	var body := JSON.stringify({"username": clean_user, "password": password})
	var err := http.request(API_URL + path, headers, HTTPClient.METHOD_POST, body)
	if err != OK:
		_request_pending = false
		auth_result.emit(false, "Server sorğusu başlatılmadı: " + str(err), "")

func _on_auth_completed(_result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	_request_pending = false
	var data: Variant = JSON.parse_string(body.get_string_from_utf8())
	if response_code < 200 or response_code >= 300 or typeof(data) != TYPE_DICTIONARY:
		var message := "Serverlə əlaqə alınmadı."
		if typeof(data) == TYPE_DICTIONARY:
			message = str(data.get("error", message))
		auth_result.emit(false, message, "")
		return
	token = str(data.get("token", ""))
	var player: Dictionary = data.get("player", {})
	username = str(player.get("username", ""))
	if token.is_empty() or username.is_empty():
		auth_result.emit(false, "Server cavabı natamamdır.", "")
		return
	socket = WebSocketPeer.new()
	var ws_error := socket.connect_to_url(API_URL.replace("https://", "wss://") + "/ws?token=" + token.uri_encode())
	if ws_error != OK:
		auth_result.emit(false, "Real vaxt bağlantısı açıla bilmədi.", "")
		return
	auth_result.emit(true, "Xoş gəldin, " + username + "!", username)

func _process(_delta: float) -> void:
	if token.is_empty():
		return
	socket.poll()
	var state := socket.get_ready_state()
	var connected := state == WebSocketPeer.STATE_OPEN
	if connected != _was_connected:
		_was_connected = connected
		connection_changed.emit(connected, 0)
	if state == WebSocketPeer.STATE_OPEN:
		while socket.get_available_packet_count() > 0:
			var packet := socket.get_packet().get_string_from_utf8()
			var data: Variant = JSON.parse_string(packet)
			if typeof(data) != TYPE_DICTIONARY:
				continue
			match str(data.get("type", "")):
				"welcome", "presence":
					connection_changed.emit(true, int(data.get("online", 1)))
				"chat":
					chat_received.emit(str(data.get("username", "?")), str(data.get("text", "")))
				"player_position":
					var p: Dictionary = data.get("player", {})
					remote_position.emit(str(p.get("username", "")), Vector3(float(p.get("x", 0)), float(p.get("y", 0)), float(p.get("z", 0))))

func send_chat(message: String) -> void:
	var clean := message.strip_edges()
	if clean.is_empty() or clean.length() > 500:
		return
	if socket.get_ready_state() == WebSocketPeer.STATE_OPEN:
		socket.send_text(JSON.stringify({"type": "chat", "text": clean}))

func send_position(position: Vector3) -> void:
	if socket.get_ready_state() == WebSocketPeer.STATE_OPEN:
		socket.send_text(JSON.stringify({"type": "position", "position": {"x": position.x, "y": position.y, "z": position.z}}))
