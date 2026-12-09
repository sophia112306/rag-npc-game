"""Alan LoRA stays a read-only HUD channel, with an early reveal boundary."""

import httpx
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.schemas.alan_chat import AlanModelResponse
from backend.schemas.game_state import GameState
from gpu_gateway.alan import AlanAdapter
from gpu_gateway.config import GatewaySettings


class StubAlanGateway:
    def __init__(self, reply: str) -> None:
        self.reply = reply
        self.requests = []

    async def generate(self, request):
        self.requests.append(request)
        return AlanModelResponse(reply=self.reply)


def test_alan_hud_chat_uses_public_context_without_advancing_turn(tmp_path):
    app = create_app(f"sqlite+aiosqlite:///{tmp_path / 'alan.db'}")
    with TestClient(app) as client:
        state = client.post("/api/game/start", json={"session_id": "alan-test"}).json()
        gateway = StubAlanGateway("請先和安德烈交談，確認林地異象。")
        app.state.alan_gateway = gateway
        result = client.post("/api/game/alan-test/alan/message", json={
            "question": "接下來怎麼辦？", "expected_state_version": state["state_version"]
        })
        assert result.status_code == 200, result.text
        assert "安德烈" in result.json()["reply"]
        sent = gateway.requests[0]
        assert sent.identity_revealed is False
        assert "安德烈" in sent.objective
        assert "評議會" not in sent.model_dump_json()
        after = client.get("/api/game/alan-test/state").json()
        assert after["turn_count"] == state["turn_count"]
        assert after["state_version"] == state["state_version"]


def test_alan_chat_rejects_early_identity_leak(tmp_path):
    app = create_app(f"sqlite+aiosqlite:///{tmp_path / 'alan.db'}")
    with TestClient(app) as client:
        state = client.post("/api/game/start", json={"session_id": "alan-test"}).json()
        app.state.alan_gateway = StubAlanGateway("我是艾倫，來自外部世界。")
        result = client.post("/api/game/alan-test/alan/message", json={
            "question": "你是誰？", "expected_state_version": state["state_version"]
        })
        assert result.status_code == 502
        assert result.json()["detail"]["code"] == "ALAN_RESPONSE_UNSAFE"


def test_transformed_save_rejects_alan_chat_before_model_call(tmp_path):
    app = create_app(f"sqlite+aiosqlite:///{tmp_path / 'alan.db'}")
    state = GameState(session_id="transformed", current_scene_id="minglin", truth_level=3)
    state.flags["is_transformed"] = True  # Old saves may lack the disconnect flag.
    gateway = StubAlanGateway("這段回覆不應產生。")
    with TestClient(app) as client:
        client.portal.call(app.state.game_orchestrator._repository.create_or_get_session, state)
        app.state.alan_gateway = gateway
        view = client.get("/api/game/transformed/state")
        assert view.status_code == 200
        assert view.json()["alan_hud"]["visible"] is False

        result = client.post("/api/game/transformed/alan/message", json={
            "question": "你還在嗎？", "expected_state_version": state.state_version,
        })
        assert result.status_code == 409
        assert result.json()["detail"]["code"] == "ALAN_OFFLINE"
        assert gateway.requests == []


def test_gpu_alan_adapter_calls_plain_chat_completion():
    seen = {}

    def upstream(request: httpx.Request) -> httpx.Response:
        seen.update(__import__("json").loads(request.content))
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": "請向安德烈詢問異象。"}}]
        })

    adapter = AlanAdapter(
        GatewaySettings(npc_model_map={"alan_walker": "alan-walker-lora"}),
        transport=httpx.MockTransport(upstream),
    )
    from backend.schemas.alan_chat import AlanModelRequest
    import asyncio
    result = asyncio.run(adapter.generate(AlanModelRequest(
        question="下一步？", scene_name="鳴霖", objective="與安德烈交談",
        available_actions=["與安德烈交談"], tone="calm",
    )))
    assert result.reply == "請向安德烈詢問異象。"
    assert seen["model"] == "alan-walker-lora"
    assert "response_format" not in seen


def _alan_system_prompt(identity_revealed: bool) -> str:
    seen = {}

    def upstream(request: httpx.Request) -> httpx.Response:
        seen.update(__import__("json").loads(request.content))
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": "先回答安德烈的盤問。"}}]
        })

    adapter = AlanAdapter(GatewaySettings(), transport=httpx.MockTransport(upstream))
    from backend.schemas.alan_chat import AlanModelRequest
    import asyncio
    asyncio.run(adapter.generate(AlanModelRequest(
        question="你是誰？", scene_name="鳴霖・林間入口", objective="回答安德烈的盤問",
        available_actions=["回答安德烈：我剛在這裡醒來。"], tone="calm",
        identity_revealed=identity_revealed,
    )))
    assert seen["model"] == "alan-lora"
    return seen["messages"][0]["content"]


def test_alan_prompt_gives_fixed_identity_answer_and_forbids_playing_npcs():
    hidden = _alan_system_prompt(identity_revealed=False)
    assert "我是視網膜連線，只有你看得到我" in hidden
    assert "不要自稱或扮演安德烈" in hidden

    revealed = _alan_system_prompt(identity_revealed=True)
    assert "可以自稱艾倫" in revealed
    assert "我是視網膜連線，只有你看得到我" not in revealed
    assert "不要自稱或扮演安德烈" in revealed
