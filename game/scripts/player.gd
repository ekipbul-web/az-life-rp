extends CharacterBody3D

@export var move_speed: float = 8.0
@export var gravity: float = 22.0
var mobile_input := Vector2.ZERO

func set_mobile_input(value: Vector2) -> void:
	mobile_input = value

func _physics_process(delta: float) -> void:
	var keyboard := Vector2(
		Input.get_action_strength("move_right") - Input.get_action_strength("move_left"),
		Input.get_action_strength("move_back") - Input.get_action_strength("move_forward")
	)
	var input_vector := keyboard if keyboard.length() > 0.05 else mobile_input
	if input_vector.length() > 1.0:
		input_vector = input_vector.normalized()

	# Camera-relative movement: forward always follows the direction the camera faces.
	var view := get_viewport().get_camera_3d()
	var forward := Vector3.FORWARD
	var right := Vector3.RIGHT
	if view != null:
		forward = -view.global_transform.basis.z
		right = view.global_transform.basis.x
		forward.y = 0.0
		right.y = 0.0
		forward = forward.normalized()
		right = right.normalized()
	var direction := right * input_vector.x + forward * -input_vector.y
	if direction.length() > 1.0:
		direction = direction.normalized()
	velocity.x = direction.x * move_speed
	velocity.z = direction.z * move_speed
	if not is_on_floor():
		velocity.y -= gravity * delta
	else:
		velocity.y = -0.1
	move_and_slide()
