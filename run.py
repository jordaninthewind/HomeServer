import logging
from app import create_app, socketio
import config

logging.basicConfig(
    level=logging.DEBUG if config.DEBUG else logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

app = create_app()

if __name__ == "__main__":
    # use_reloader=False: nodemon handles restarts. Flask's reloader would import the
    # app twice, and both processes would fight over the camera and GPIO pin.
    socketio.run(
        app,
        host=config.HOST,
        port=config.PORT,
        debug=config.DEBUG,
        use_reloader=False,
        allow_unsafe_werkzeug=True,
    )
