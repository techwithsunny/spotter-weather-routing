from django.urls import path
from django.views.decorators.cache import never_cache

from planner import views

urlpatterns = [
    path("api/health", views.health),
    path("api/geocode", never_cache(views.geocode)),
    path("api/plan", never_cache(views.plan)),
    path("api/heatmap", never_cache(views.heatmap)),
]
