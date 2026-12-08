#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Discovery entrypoint under /tests for python3 -m unittest discover -s tests
"""

import os
import sys

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from python.trend_following_pro.test_trend_following import TrendFollowingProTests  # noqa: F401
