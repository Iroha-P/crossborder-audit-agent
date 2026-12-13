from io import BytesIO
from subprocess import CompletedProcess

import pytest
from PIL import Image

from app import ocr


def png(width=100, height=50):
    data = BytesIO()
    Image.new("RGB", (width, height), "gray").save(data, format="PNG")
    return data.getvalue()


@pytest.mark.parametrize("data", [b"not an image", png(12, 12), png(5001, 30), bytes(ocr.MAX_BYTES+1)])
def test_invalid_input(data):
    with pytest.raises(ValueError):
        ocr.decode(data)


def test_pixel_input_and_verbatim_line(monkeypatch):
    def recognize(args, **kwargs):
        assert args[1:3] == ["stdin", "stdout"]
        assert Image.open(BytesIO(kwargs["input"])).size == (100, 50)
        return CompletedProcess(args, 0, stdout=(
            b"level\tblock_num\tpar_num\tline_num\tleft\ttop\twidth\theight\tconf\ttext\n"
            b"5\t1\t1\t1\t10\t5\t20\t10\t99\t100%\n"
            b"5\t1\t1\t1\t40\t5\t40\t10\t83\tSILK\n"))
    monkeypatch.setattr(ocr.subprocess, "run", recognize)
    block, = ocr.read_image(png())["blocks"]
    assert block["quote"] == "100% SILK"
    assert block["confidence"] == .83
    assert block["bbox"] == [.1, .1, .8, .3]


def test_ocr_failure_never_falls_back(monkeypatch):
    def missing(*args, **kwargs):
        raise FileNotFoundError
    monkeypatch.setattr(ocr.subprocess, "run", missing)
    with pytest.raises(FileNotFoundError):
        ocr.read_image(png())


def test_white_paper_needs_confident_dark_strokes():
    from PIL import ImageDraw, ImageFilter
    text = Image.new("L", (320, 32), 255)
    pen = ImageDraw.Draw(text)
    for x in range(4, 320, 16):
        pen.rectangle((x, 2, x + 3, 29), fill=18)
    assert ocr.line_clarity(text, .96) >= .65
    assert ocr.line_clarity(text, .60) < .65
    assert ocr.line_clarity(text.filter(ImageFilter.GaussianBlur(5)), .96) < .65
    assert ocr.line_clarity(Image.new("L", text.size, 255), .99) == 0
