Way ratings for the comfort index (#321): `cloudbuild-api.yaml` copies
`cycling-rating-ways.sqlite` from the tiles bucket here before the image build
(written by `routing/rating_report.py --tiles`). Without it the API rates
routes with `class:bicycle` only. The file is not committed.
