extends Node3D

func _ready() -> void:
	# Lightweight prototype environment. The Baku city map will be added in a later milestone.
	var player := get_node_or_null("Player")
	if player:
		var script := load("res://scripts/player.gd")
		player.set_script(script)
		_build_player_visual(player)
		_build_camera(player)

func _build_player_visual(player: CharacterBody3D) -> void:
	var body := MeshInstance3D.new()
	var mesh := CapsuleMesh.new()
	mesh.radius = 0.35
	mesh.height = 1.8
	body.mesh = mesh
	body.position.y = 0.9
	var material := StandardMaterial3D.new()
	material.albedo_color = Color(0.12, 0.35, 0.72)
	body.material_override = material
	player.add_child(body)

	var collision := CollisionShape3D.new()
	var shape := CapsuleShape3D.new()
	shape.radius = 0.35
	shape.height = 1.8
	collision.shape = shape
	collision.position.y = 0.9
	player.add_child(collision)

func _build_camera(player: CharacterBody3D) -> void:
	var pivot := Node3D.new()
	pivot.name = "CameraPivot"
	pivot.position.y = 1.5
	player.add_child(pivot)
	var camera := Camera3D.new()
	camera.position = Vector3(0, 1.2, 5.5)
	camera.rotation_degrees.x = -12
	camera.current = true
	pivot.add_child(camera)
