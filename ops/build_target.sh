# Sourced by ops/map_build.sh and the deploy workflows (bash): settings for
# one build target (#55).
#
#   TARGET=produktion   production services munichways-radlnavi-*; their map
#                       region is ops/production-region (oberbayern|bayern)
#   TARGET=bayern-test  test services munichways-radlnavi-bayern-*, all Bayern
#   TARGET=formel-test  #57 comparison services munichways-radlnavi-formel-*:
#                       Oberbayern, Standard routing weighted by the
#                       Universalformel instead of class:bicycle
#
# Sizes and build machines follow the map region, names follow the target.
# class_bicycle: RADLNAVI_CLASS_BICYCLE of the Standard routing ('' = production).
class_bicycle=''
case "${TARGET:?}" in
  produktion)
    MAP_REGION=$(tr -d ' \r\n' < "$(dirname "${BASH_SOURCE[0]}")/production-region")
    prefix=munichways-radlnavi; suffix=''
    # Address search before the map is shown: Munich (frontend default).
    search_viewbox='' ;;
  bayern-test)
    MAP_REGION=bayern
    prefix=munichways-radlnavi-bayern; suffix=-bayern
    search_viewbox=8.9,50.6,13.9,47.2 ;;
  formel-test)
    # Routes are compared in Munich: Oberbayern is enough and builds cheaply.
    MAP_REGION=oberbayern
    prefix=munichways-radlnavi-formel; suffix=-formel
    search_viewbox=''; class_bicycle=formula ;;
  *) echo "Unknown TARGET '$TARGET' (expected produktion, bayern-test or formel-test)" >&2; return 1 ;;
esac

case "$MAP_REGION" in
  oberbayern)
    routing_memory=2Gi; routing_cpu=1; api_memory=1Gi; api_env=gen1
    routing_timeout=30; request_timeout=60; osrm_mmap=0
    routing_machine=(); geo_machine=(); routing_region=europe-west3; timeout=3600s
    tiles_machine=()
    frontend_machine=() ;;
  bayern)
    # Graph mapped instead of loaded (#55): ~1.2 GiB used; the first reads
    # after a start need the second CPU.
    routing_memory=2Gi; routing_cpu=2; api_memory=2Gi; osrm_mmap=1
    # The 11.4 GB geo.db is read lazily from the image; gen2 reads it faster.
    api_env=gen2
    # Safety margin: the first route after a start can take ~15 s.
    routing_timeout=90; request_timeout=150
    routing_machine=(--machine-type=e2-highcpu-32 --disk-size=200)
    # Cloud Build allows e2-highcpu-32 only in the global region for this
    # project (quota); images and services stay in europe-west3.
    routing_region=global
    geo_machine=(--machine-type=e2-highcpu-8 --disk-size=200)
    # #57 rating map: the export needs ~4.5 GB for Bayern (1.4 GB Oberbayern).
    tiles_machine=(--machine-type=e2-highcpu-8)
    timeout=7200s
    # Overlay from the 860 MB extract.
    frontend_machine=(--machine-type=e2-highcpu-8 --timeout=7200s) ;;
  *) echo "Unknown map region '$MAP_REGION' (expected oberbayern or bayern)" >&2; return 1 ;;
esac
