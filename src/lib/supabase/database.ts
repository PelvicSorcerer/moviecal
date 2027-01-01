export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

/** A time given to start_friend_plan and add_friend_plan_times. Links are not accepted there. */
export type FriendPlanTimeInput = {
  city?: string | null;
  format?: string | null;
  /** YYYY-MM-DDTHH:mm on the theater's clock, with no offset. */
  starts_at_local: string;
  theater_name: string;
  time_zone: string;
};

/** What read_watchlist_vote returns. */
export type WatchlistVote = {
  id: string;
  started_at: string;
  you_are_in_it: boolean;
  everyone_finished: boolean;
  people: { membership_id: string; display_name: string | null; is_you: boolean; finished: boolean }[];
  /** Empty for someone who wasn't asked. */
  movies: {
    movie_id: number;
    your_answer: WatchlistVoteAnswer | null;
    /** Null until everyone has finished. */
    totals: Record<WatchlistVoteAnswer, number> | null;
    /** Only in a theater vote. Those still ahead, soonest first, and never empty. */
    showings?: WatchlistVoteShowing[];
  }[];
  /** Left out of a vote for home. The rest below is only for the people asked. */
  place?: 'theater';
  /** Can be someone's home. Never log it. */
  zip?: string;
  /** The starter's calendar day, as YYYY-MM-DD. */
  day?: string;
  /** How many of its movies had their last showing start. They are not in `movies`. */
  ran_out?: number;
};
/** Words and links that anyone on the list may have sent: escape them where shown. */
export type WatchlistVoteShowing = {
  /** The moment, with an offset. */
  starts_at: string;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm. */
  starts_at_local: string;
  theater_name: string;
  city: string | null;
  distance_miles: number | null;
  format: string | null;
  booking_url: string | null;
  /** The showtimes source, for the credit. */
  source: string;
};
/** What a theater vote is started or extended with: movie id to its showings. */
export type WatchlistVoteMovieShowings = Record<string, WatchlistVoteShowing[]>;
export type WatchlistVoteAnswer = 'yes' | 'fine' | 'no';

/** What read_everyones_list_order returns. */
export type EveryonesListOrder = {
  /** The movies at least one person placed, in everyone's order. */
  item_ids: string[];
  /** The rest, which come after them. Longest on the list first. */
  not_placed_item_ids: string[];
  /** How many people's orders it is made from. */
  order_count: number;
  /** How many people are on the list. */
  people_count: number;
};

/** A theater in `area_checks.theaters`, with what it shows on the day that was read. */
export type AreaTheater = {
  latitude: number;
  longitude: number;
  tmdb_ids: number[];
  unmatched_titles: string[];
};

/** A theater in `region_theaters.theaters`. The ZIP code is the theater's own. */
export type RegionTheater = {
  latitude: number;
  longitude: number;
  zip: string;
};

export interface Database {
  public: {
    Tables: {
      area_checks: {
        Row: {
          area: string;
          checked_at: string;
          showings_on: string;
          theaters: AreaTheater[] | null;
        };
        Insert: {
          area: string;
          checked_at: string;
          showings_on: string;
          theaters?: AreaTheater[] | null;
        };
        Update: Partial<Database['public']['Tables']['area_checks']['Row']>;
        Relationships: [];
      };
      calendar_tokens: {
        Row: {
          created_at: string;
          id: string;
          token: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          token: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          token?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      friend_circle_counted_lists: {
        Row: {
          member_id: string;
          membership_id: string;
          watchlist_id: string;
        };
        Insert: {
          member_id: string;
          membership_id: string;
          watchlist_id: string;
        };
        Update: Partial<Database['public']['Tables']['friend_circle_counted_lists']['Row']>;
        Relationships: [];
      };
      friend_circle_invite_links: {
        Row: {
          circle_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        Insert: {
          circle_id: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          circle_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [];
      };
      friend_circle_members: {
        Row: {
          circle_id: string;
          display_name: string;
          id: string;
          joined_at: string;
          user_id: string;
        };
        Insert: {
          circle_id: string;
          display_name: string;
          id?: string;
          joined_at?: string;
          user_id: string;
        };
        Update: {
          circle_id?: string;
          display_name?: string;
          id?: string;
          joined_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      friend_circles: {
        Row: {
          created_at: string;
          id: string;
          name: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      friend_plan_marks: {
        Row: {
          member_id: string;
          plan_id: string;
          time_id: string;
        };
        Insert: {
          member_id: string;
          plan_id: string;
          time_id: string;
        };
        Update: Partial<Database['public']['Tables']['friend_plan_marks']['Row']>;
        Relationships: [];
      };
      friend_plan_people: {
        Row: {
          answer: 'none' | 'times' | 'not_this_time';
          going: boolean | null;
          member_id: string;
          plan_id: string;
        };
        Insert: {
          answer?: 'none' | 'times' | 'not_this_time';
          going?: boolean | null;
          member_id: string;
          plan_id: string;
        };
        Update: Partial<Database['public']['Tables']['friend_plan_people']['Row']>;
        Relationships: [];
      };
      friend_plan_times: {
        Row: {
          auditorium: string | null;
          booking_url: string | null;
          city: string | null;
          created_at: string;
          format: string | null;
          id: string;
          plan_id: string;
          source: string | null;
          starts_at_local: string;
          theater_name: string;
          tickets_url: string | null;
          time_zone: string;
        };
        Insert: {
          auditorium?: string | null;
          booking_url?: string | null;
          city?: string | null;
          created_at?: string;
          format?: string | null;
          id?: string;
          plan_id: string;
          source?: string | null;
          starts_at_local: string;
          theater_name: string;
          tickets_url?: string | null;
          time_zone: string;
        };
        Update: Partial<Database['public']['Tables']['friend_plan_times']['Row']>;
        Relationships: [];
      };
      friend_plans: {
        Row: {
          circle_id: string;
          created_at: string;
          id: string;
          movie_id: number;
          picked_time_id: string | null;
          started_by: string | null;
        };
        Insert: {
          circle_id: string;
          created_at?: string;
          id: string;
          movie_id: number;
          picked_time_id?: string | null;
          started_by?: string | null;
        };
        Update: Partial<Database['public']['Tables']['friend_plans']['Row']>;
        Relationships: [];
      };
      movies: {
        Row: {
          id: number;
          raw_json: Json;
          release_date: string | null;
          title: string;
          tmdb_id: number;
          updated_at: string;
        };
        Insert: {
          id?: number;
          raw_json?: Json;
          release_date?: string | null;
          title: string;
          tmdb_id: number;
          updated_at?: string;
        };
        Update: {
          id?: number;
          raw_json?: Json;
          release_date?: string | null;
          title?: string;
          tmdb_id?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      home_zips: {
        Row: {
          user_id: string;
          zip: string;
        };
        Insert: {
          user_id: string;
          zip: string;
        };
        Update: Partial<Database['public']['Tables']['home_zips']['Row']>;
        Relationships: [];
      };
      home_zip_checks: {
        Row: {
          checks: number;
          started_on: string;
          user_id: string;
        };
        Insert: {
          checks: number;
          started_on: string;
          user_id: string;
        };
        Update: Partial<Database['public']['Tables']['home_zip_checks']['Row']>;
        Relationships: [];
      };
      push_devices: {
        Row: {
          confirmed_at: string;
          created_at: string;
          token: string;
          user_id: string;
        };
        Insert: {
          confirmed_at?: string;
          created_at?: string;
          token: string;
          user_id: string;
        };
        Update: Partial<Database['public']['Tables']['push_devices']['Row']>;
        Relationships: [];
      };
      /** Private: read and change only with the person's own client. The service role can't. */
      seat_notes: {
        Row: {
          auditorium: string;
          best_row: string | null;
          id: string;
          layout: string | null;
          rows: string;
          theater_id: string;
          theater_name: string;
          user_id: string;
        };
        Insert: {
          auditorium: string;
          best_row?: string | null;
          id?: string;
          layout?: string | null;
          rows: string;
          theater_id: string;
          theater_name: string;
          user_id: string;
        };
        Update: Partial<Omit<Database['public']['Tables']['seat_notes']['Row'], 'id' | 'user_id'>>;
        Relationships: [];
      };
      region_theaters: {
        Row: {
          read_at: string;
          region: string;
          theaters: RegionTheater[];
        };
        Insert: {
          read_at: string;
          region: string;
          theaters: RegionTheater[];
        };
        Update: Partial<Database['public']['Tables']['region_theaters']['Row']>;
        Relationships: [];
      };
      showtimes_lookups: {
        Row: {
          id: boolean;
          left_this_week: number;
          read_at: string;
        };
        Insert: {
          id?: boolean;
          left_this_week: number;
          read_at: string;
        };
        Update: Partial<Database['public']['Tables']['showtimes_lookups']['Row']>;
        Relationships: [];
      };
      theater_checks: {
        Row: {
          checked_at: string;
          id: boolean;
          playing_tmdb_ids: number[];
          unmatched_titles: string[];
        };
        Insert: {
          checked_at: string;
          id?: boolean;
          playing_tmdb_ids: number[];
          unmatched_titles: string[];
        };
        Update: Partial<Database['public']['Tables']['theater_checks']['Row']>;
        Relationships: [];
      };
      watched_movies: {
        Row: {
          movie_id: number;
          user_id: string;
          watched_at: string;
        };
        Insert: {
          movie_id: number;
          user_id: string;
          watched_at?: string;
        };
        Update: {
          movie_id?: number;
          user_id?: string;
          watched_at?: string;
        };
        Relationships: [];
      };
      watchlist_invite_links: {
        Row: {
          created_at: string;
          created_by_user_id: string;
          expires_at: string | null;
          id: string;
          revoked_at: string | null;
          token_hash: string;
          watchlist_id: string;
        };
        Insert: {
          created_at?: string;
          created_by_user_id: string;
          expires_at?: string | null;
          id?: string;
          revoked_at?: string | null;
          token_hash: string;
          watchlist_id: string;
        };
        Update: {
          created_at?: string;
          created_by_user_id?: string;
          expires_at?: string | null;
          id?: string;
          revoked_at?: string | null;
          token_hash?: string;
          watchlist_id?: string;
        };
        Relationships: [];
      };
      watchlist_items: {
        Row: {
          added_at: string;
          id: string;
          movie_id: number;
          placed_at: string | null;
          placed_roughly: boolean;
          position: number | null;
          user_id: string | null;
          watchlist_id: string;
        };
        // The three about the order are left out below: only functions change them.
        Insert: {
          added_at?: string;
          id?: string;
          movie_id: number;
          user_id?: string | null;
          watchlist_id?: string | null;
        };
        Update: {
          added_at?: string;
          id?: string;
          movie_id?: number;
          user_id?: string | null;
          watchlist_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'watchlist_items_movie_id_fkey';
            columns: ['movie_id'];
            isOneToOne: false;
            referencedRelation: 'movies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'watchlist_items_watchlist_id_fkey';
            columns: ['watchlist_id'];
            isOneToOne: false;
            referencedRelation: 'watchlists';
            referencedColumns: ['id'];
          },
        ];
      };
      watchlist_memberships: {
        Row: {
          accepted_at: string | null;
          created_at: string;
          id: string;
          invited_by_user_id: string | null;
          role: string;
          user_id: string;
          watchlist_id: string;
        };
        Insert: {
          accepted_at?: string | null;
          created_at?: string;
          id?: string;
          invited_by_user_id?: string | null;
          role: string;
          user_id: string;
          watchlist_id: string;
        };
        Update: {
          accepted_at?: string | null;
          created_at?: string;
          id?: string;
          invited_by_user_id?: string | null;
          role?: string;
          user_id?: string;
          watchlist_id?: string;
        };
        Relationships: [];
      };
      watchlist_member_names: {
        Row: { display_name: string; membership_id: string; user_id: string; watchlist_id: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      watchlist_own_places: {
        // Private: row level security gives a person only their own.
        Row: {
          item_id: string;
          placed_at: string;
          placed_roughly: boolean;
          position: number;
          user_id: string;
          watchlist_id: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      watchlist_picks: {
        Row: { item_id: string; picked_at: string; picked_by: string | null; watchlist_id: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      vote_theater_lookups: {
        Row: {
          looked_up_on: string;
          lookups: number;
          user_id: string;
        };
        Insert: {
          looked_up_on: string;
          lookups: number;
          user_id: string;
        };
        Update: Partial<Database['public']['Tables']['vote_theater_lookups']['Row']>;
        Relationships: [];
      };
      watchlist_vote_people: {
        // `answers` is left out on purpose: no API role can read it.
        Row: { finished_at: string | null; membership_id: string; user_id: string; vote_id: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      watchlist_votes: {
        // `zip`, `day` and `showings` are left out on purpose: no API role can read them.
        Row: { id: string; item_ids: string[]; place: 'home' | 'theater'; started_at: string; watchlist_id: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      watchlists: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          name: string;
          only_owner_orders: boolean;
          owner_user_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          name: string;
          only_owner_orders?: boolean;
          owner_user_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          name?: string;
          only_owner_orders?: boolean;
          owner_user_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      can_change_list_order: {
        Args: { target_watchlist_id: string };
        Returns: boolean;
      };
      claim_home_zip_check: {
        Args: { daily_limit: number; target_user_id: string };
        Returns: boolean;
      };
      claim_vote_theater_lookup: {
        Args: { daily_limit: number; target_user_id: string };
        Returns: boolean;
      };
      clear_list_order: {
        Args: { target_watchlist_id: string };
        Returns: undefined;
      };
      set_only_owner_orders: {
        Args: { only_owner: boolean; target_watchlist_id: string };
        Returns: undefined;
      };
      place_watchlist_item: {
        Args: {
          after_item_id: string | null;
          roughly?: boolean;
          target_item_id: string;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      place_watchlist_items_last: {
        Args: {
          target_item_ids: string[];
          target_watchlist_id: string;
        };
        Returns: number;
      };
      unplace_watchlist_item: {
        Args: {
          target_item_id: string;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      place_own_watchlist_item: {
        Args: {
          after_item_id: string | null;
          roughly?: boolean;
          target_item_id: string;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      place_own_watchlist_items_last: {
        Args: {
          target_item_ids: string[];
          target_watchlist_id: string;
        };
        Returns: number;
      };
      unplace_own_watchlist_item: {
        Args: {
          target_item_id: string;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      clear_own_list_order: {
        Args: { target_watchlist_id: string };
        Returns: undefined;
      };
      read_everyones_list_order: {
        Args: { target_watchlist_id: string };
        Returns: EveryonesListOrder | null;
      };
      set_watchlist_member_name: {
        Args: { member_name: string; target_watchlist_id: string };
        Returns: undefined;
      };
      shared_list_people: {
        Args: { target_watchlist_id: string };
        Returns: { display_name: string | null; is_you: boolean; membership_id: string }[];
      };
      start_watchlist_vote: {
        Args: {
          asked_membership_ids: string[];
          /** The three below go with a theater vote, and only with one. */
          movie_showings?: WatchlistVoteMovieShowings;
          near_zip?: string;
          vote_day?: string;
          target_movie_ids: number[];
          target_watchlist_id: string;
          /** For home when left out. */
          vote_place?: 'home' | 'theater';
        };
        Returns: { started: boolean; vote_id: string }[];
      };
      read_watchlist_vote: {
        Args: { target_watchlist_id: string };
        Returns: WatchlistVote | null;
      };
      save_watchlist_vote_answers: {
        Args: { new_answers: Record<string, WatchlistVoteAnswer>; target_vote_id: string };
        Returns: undefined;
      };
      finish_watchlist_vote: {
        Args: { target_vote_id: string };
        Returns: undefined;
      };
      add_watchlist_vote_movies: {
        Args: {
          /** Needed in a theater vote, and refused in one for home. */
          movie_showings?: WatchlistVoteMovieShowings;
          target_movie_ids: number[];
          target_vote_id: string;
        };
        Returns: undefined;
      };
      end_watchlist_vote: {
        Args: { target_vote_id: string };
        Returns: boolean;
      };
      set_watchlist_pick: {
        Args: { target_movie_id: number; target_watchlist_id: string };
        Returns: undefined;
      };
      read_watchlist_pick: {
        Args: { target_watchlist_id: string };
        Returns: { movie_id: number; picked_at: string; picked_by_membership_id: string | null }[];
      };
      forget_push_device: {
        Args: {
          device_token: string;
          target_user_id: string;
        };
        Returns: undefined;
      };
      register_push_device: {
        Args: {
          device_token: string;
          target_user_id: string;
        };
        Returns: undefined;
      };
      accept_watchlist_invite: {
        Args: {
          acting_user_id: string;
          invite_token_hash: string;
        };
        Returns: {
          joined: boolean;
          kind: string;
          name: string;
          owner_user_id: string;
          watchlist_id: string;
        }[];
      };
      create_friend_circle: {
        Args: {
          circle_name: string;
          member_name: string;
        };
        Returns: string;
      };
      create_another_friend_circle: {
        Args: {
          circle_name: string;
          member_name: string;
        };
        Returns: string;
      };
      current_friend_circle_id: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      current_friend_circle_ids: {
        Args: Record<string, never>;
        Returns: string[];
      };
      rotate_named_friend_circle_invite_link: {
        Args: {
          new_token_hash: string | null;
          target_circle_id: string;
        };
        Returns: string | null;
      };
      remove_named_friend_circle_member: {
        Args: {
          target_circle_id: string;
          target_member_id: string;
        };
        Returns: boolean;
      };
      leave_named_friend_circle: {
        Args: {
          target_circle_id: string;
        };
        Returns: undefined;
      };
      set_named_friend_circle_list_counts: {
        Args: {
          counts: boolean;
          target_circle_id: string;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      named_friend_circle_counted_list_ids: {
        Args: {
          target_circle_id: string;
        };
        Returns: string[];
      };
      all_friend_circles_shared_movies: {
        Args: Record<string, never>;
        Returns: {
          already_known: boolean;
          circle_id: string;
          member_ids: string[];
          movie_id: number;
        }[];
      };
      current_friend_circle_counted_list_ids: {
        Args: Record<string, never>;
        Returns: string[];
      };
      set_friend_circle_list_counts: {
        Args: {
          counts: boolean;
          target_watchlist_id: string;
        };
        Returns: undefined;
      };
      add_friend_plan_times: {
        Args: {
          new_times: FriendPlanTimeInput[];
          target_plan_id: string;
        };
        Returns: string[];
      };
      answer_friend_plan: {
        Args: {
          marked_time_ids: string[];
          not_this_time: boolean;
          target_plan_id: string;
        };
        Returns: undefined;
      };
      cancel_friend_plan: {
        Args: {
          target_plan_id: string;
        };
        Returns: undefined;
      };
      current_friend_plan_ids: {
        Args: Record<string, never>;
        Returns: string[];
      };
      pick_friend_plan_time: {
        Args: {
          target_plan_id: string;
          target_time_id: string;
        };
        Returns: undefined;
      };
      set_friend_plan_going: {
        Args: {
          is_going: boolean;
          target_plan_id: string;
          target_time_id: string;
        };
        Returns: undefined;
      };
      start_friend_plan: {
        Args: {
          asked_member_ids: string[];
          new_plan_id: string;
          new_times: FriendPlanTimeInput[];
          target_movie_id: number;
        };
        Returns: string[];
      };
      friend_circle_shared_movies: {
        Args: Record<string, never>;
        Returns: {
          already_known: boolean;
          member_ids: string[];
          movie_id: number;
        }[];
      };
      join_friend_circle: {
        Args: {
          invite_token_hash: string;
          member_name: string;
        };
        Returns: {
          circle_id: string;
          circle_name: string;
          joined: boolean;
        }[];
      };
      join_another_friend_circle: {
        Args: {
          invite_token_hash: string;
          member_name: string;
        };
        Returns: {
          circle_id: string;
          circle_name: string;
          joined: boolean;
        }[];
      };
      leave_friend_circle: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      remove_friend_circle_member: {
        Args: {
          target_member_id: string;
        };
        Returns: boolean;
      };
      rotate_friend_circle_invite_link: {
        Args: {
          new_token_hash: string | null;
        };
        Returns: string | null;
      };
      rotate_watchlist_invite_link: {
        Args: {
          target_watchlist_id: string;
          new_token_hash: string | null;
        };
        Returns: Database['public']['Tables']['watchlist_invite_links']['Row'] | null;
      };
      can_edit_watchlist: {
        Args: {
          target_watchlist_id: string;
          target_user_id: string;
        };
        Returns: boolean;
      };
      ensure_personal_watchlist_for_user: {
        Args: {
          target_user_id: string;
        };
        Returns: string;
      };
      is_active_watchlist_member: {
        Args: {
          target_watchlist_id: string;
          target_user_id: string;
        };
        Returns: boolean;
      };
      is_watchlist_owner: {
        Args: {
          target_watchlist_id: string;
          target_user_id: string;
        };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
